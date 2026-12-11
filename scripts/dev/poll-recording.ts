// The supervisor keeps the custody journals and signer state outside the recording backend.
// Reopening a stopped poll never reconstructs one copy from another.
import { lstatSync } from "node:fs";
import { join } from "node:path";
import {
  checkAdmissionSigner,
  createAdmissionSigner,
  type AdmissionWitnessCustody,
} from "../../remote/format2/admission-signer.ts";
import { openCountSignerCheckpoint } from "../../remote/format2/count-signer-checkpoint.ts";
import { openCanvassSigner } from "../../remote/format2/canvass-signer.ts";
import { openVotingSigner } from "../../remote/format2/voting-signer.ts";
import {
  checkedCheckpointKeys,
  openWitnessSigner,
  type WitnessStage,
} from "../../remote/format2/witness-signer.ts";
import type { CheckpointKeys } from "../../remote/format2/setup.ts";
import type { RecordingStore, Witness } from "../../remote/format2/coordinator.ts";
import type { CustodyBinding } from "../../remote/format2/custody-dispatch.ts";
import type { Operators, Outcome } from "../../remote/format2/operator.ts";
import { openPrefix } from "../../remote/format2/prefix.ts";
import type { Head, Pins } from "../../remote/format2/recording.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import {
  openSqliteCloseCustody,
  type SQLiteCloseCustody,
} from "../../remote/format2/sqlite-close-custody.ts";

export interface PollBackend {
  writer: string;
  open(pins: Pins, history: Buffer, binding: CustodyBinding): Promise<RecordingStore>;
  reopen(pins: Pins, binding: CustodyBinding): Promise<RecordingStore>;
}

function exists(file: string) {
  return !!lstatSync(file, { throwIfNoEntry: false });
}

// The poll and each attempt to close it have different lifetimes. Each
// releases the handles it opened in reverse order, including on refusal.
function handles() {
  const resources: { close(): void }[] = [];
  function own<T extends { close(): void }>(item: T): T {
    resources.push(item);
    return item;
  }
  function close() {
    const item = resources.pop();
    if (!item) return;
    try {
      item.close();
    } finally {
      close();
    }
  }
  return { own, close };
}

interface PollRecording {
  readonly reservationId: string;
  store: RecordingStore;
  witness: Witness;
  finish(head: Head, operators: Omit<Operators, "witness">): Promise<Outcome>;
  close(): void;
}

export async function openPollRecording(
  folder: string,
  pins: Pins,
  history: Buffer,
  backend: PollBackend,
  restart: boolean,
  votingKeyDigest: string,
  canvassKeyDigest: string,
  checkpointKeys: CheckpointKeys,
  custody?: AdmissionWitnessCustody,
): Promise<PollRecording> {
  const trusted = Object.freeze({ ...pins });
  const keys = await checkedCheckpointKeys(trusted, history, checkpointKeys);
  const { writer } = backend;
  const path = join(folder, "close.sqlite");
  const { own, close } = handles();
  try {
    // openPrefix verifies the opening before its exclusive creation. Use the
    // same verified bytes for both the reservation head and the primary.
    const prefix = own(
      await openPrefix(join(folder, "prefix.sqlite"), trusted, restart ? undefined : history),
    );
    const opening = restart ? undefined : await prefix.read();
    const authority = own(
      openSqliteCustody(
        join(folder, "reservation.sqlite"),
        trusted,
        opening && { writer, head: opening },
      ),
    );
    const binding = { writer, authority };
    const primary = own(
      opening
        ? await backend.open(trusted, opening.history, binding)
        : await backend.reopen(trusted, binding),
    );
    const store = withRetention(primary, trusted, prefix);
    const { bindClose, prepareCanvass, prepareTally } = store;
    if (!bindClose || !prepareCanvass || !prepareTally) throw Error("custody-unsupported");

    const roles = {
      voting: { open: openVotingSigner, keyDigest: votingKeyDigest },
      canvass: { open: openCanvassSigner, keyDigest: canvassKeyDigest },
    };
    type Role = keyof typeof roles;
    function files(role: Role | WitnessStage) {
      return {
        signerPath: join(folder, role + "-signer.sqlite"),
        checkpointPath: join(folder, role + "-checkpoint.sqlite"),
      };
    }
    // Each pair of files predates that role's first signing request.
    // A missing pair after the request must never authorize a new key call.
    function signing(
      book: SQLiteCloseCustody,
      frozen: Head & { history: Buffer },
      provision: boolean,
    ) {
      const attempt = handles();
      const scope = { authority, ledger: book, writer, pins: trusted, frozen };
      function filesFor(role: Role | WitnessStage) {
        const { signerPath, checkpointPath } = files(role);
        const create =
          provision && !book.snapshot()[role] && !exists(signerPath) && !exists(checkpointPath);
        const checkpoint = attempt.own(openCountSignerCheckpoint(checkpointPath, create));
        return { signerPath, checkpoint, create };
      }
      return {
        async row(role: Role, key: Operators[Role]) {
          const { signerPath, checkpoint, create } = filesFor(role);
          const { open, keyDigest } = roles[role];
          return attempt.own(
            await open(
              signerPath,
              checkpoint,
              { ...scope, mode: "rehearsal", keyDigest },
              key,
              create,
            ),
          ).sign;
        },
        async note(role: WitnessStage) {
          const { signerPath, checkpoint, create } = filesFor(role);
          return attempt.own(
            await openWitnessSigner(role, signerPath, checkpoint, { ...scope, keys }, create),
          ).sign;
        },
        close: attempt.close,
      };
    }

    let ledger: SQLiteCloseCustody | undefined;
    const pin = authority.closeBinding();
    if (pin || exists(path)) {
      ledger = own(openSqliteCloseCustody(path, trusted, authority));
      if (pin && pin.binding.id !== ledger.id) throw Error("custody-mismatch");
      // An acknowledged binding must still match the primary and every
      // journal row. Before acknowledgment only an empty ledger can exist.
      if (pin?.acknowledged) await bindClose(pin.binding.head, ledger);
      else if (ledger.snapshot().serial !== 0) throw Error("custody-mismatch");
    }

    for (const role of ["voting", "canvass", "close-witness", "count-witness"] as const) {
      const { signerPath, checkpointPath } = files(role);
      if (!ledger?.snapshot()[role] && !exists(signerPath) && !exists(checkpointPath)) continue;
      if (!ledger || !pin?.acknowledged) throw Error("custody-mismatch");
      const current = await store.state();
      if (!current.frozen) throw Error("custody-mismatch");
      // Validate restart without requesting a signature or creating a file.
      const attempt = signing(ledger, current, false);
      try {
        if (role === "close-witness" || role === "count-witness") await attempt.note(role);
        else
          await attempt.row(role, () => {
            throw Error("custody-mismatch");
          });
      } finally {
        attempt.close();
      }
    }

    // A pending reservation can outlive this process. Check its signer
    // evidence before either recovery or the voting service can use it.
    await checkAdmissionSigner(folder, trusted, writer, authority, prefix, keys);
    return {
      store,
      reservationId: authority.id,
      witness: createAdmissionSigner(folder, trusted, writer, authority, prefix, keys, custody),
      async finish(head, operators) {
        const target = { size: head.size, root: head.root };
        const { voting, canvass, count } = operators;
        const current = await store.state();
        if (!current.frozen || current.size !== target.size || current.root !== target.root)
          throw Error("stale-head");
        // Only the first explicit finish may provision the ledger. A lost
        // reply retries the same binding, including an interrupted intent.
        if (!ledger) {
          const create = !authority.closeBinding() && !exists(path);
          ledger = own(openSqliteCloseCustody(path, trusted, authority, create));
        }
        await bindClose(target, ledger);
        const book = ledger;
        const attempt = signing(book, current, true);
        try {
          // Only the acknowledged voting row determines the next statement.
          const signVoting = await attempt.row("voting", voting);
          if (!book.snapshot().canvass) await prepareCanvass(target, book, "rehearsal", signVoting);
          const signCanvass = await attempt.row("canvass", canvass);
          const closeNote = await attempt.note("close-witness");
          const countNote = await attempt.note("count-witness");
          return await prepareTally(target, book, "rehearsal", {
            voting: signVoting,
            canvass: signCanvass,
            count,
            witness: (text) =>
              book.snapshot()["count-witness"] ? countNote(text) : closeNote(text),
          });
        } finally {
          attempt.close();
        }
      },
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
