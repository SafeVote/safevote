// The supervisor keeps the custody journals and signer state outside the recording backend.
// Reopening a stopped poll never reconstructs one copy from another.
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { openCountSignerCheckpoint } from "../../remote/format2/count-signer-checkpoint.ts";
import { openCanvassSigner } from "../../remote/format2/canvass-signer.ts";
import { openVotingSigner } from "../../remote/format2/voting-signer.ts";
import type { RecordingStore } from "../../remote/format2/coordinator.ts";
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

interface PollRecording {
  store: RecordingStore;
  finish(head: Head, operators: Operators): Promise<Outcome>;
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
): Promise<PollRecording> {
  const trusted = Object.freeze({ ...pins });
  const { writer } = backend;
  const path = join(folder, "close.sqlite");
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
    function files(role: Role) {
      return {
        signerPath: join(folder, role + "-signer.sqlite"),
        checkpointPath: join(folder, role + "-checkpoint.sqlite"),
      };
    }
    // Each pair of files predates that role's first signing request.
    // A missing pair after the request must never authorize a new key call.
    async function withSigner<T>(
      role: Role,
      frozen: Head & { history: Buffer },
      book: SQLiteCloseCustody,
      key: Operators[Role],
      run: (sign: Operators[Role]) => Promise<T>,
      provision: boolean,
    ): Promise<T> {
      const { signerPath, checkpointPath } = files(role);
      const { open, keyDigest } = roles[role];
      const create =
        provision && !book.snapshot()[role] && !exists(signerPath) && !exists(checkpointPath);
      const checkpoint = openCountSignerCheckpoint(checkpointPath, create);
      try {
        const signer = await open(
          signerPath,
          checkpoint,
          {
            authority,
            ledger: book,
            writer,
            pins: trusted,
            frozen,
            mode: "rehearsal",
            keyDigest,
          },
          key,
          create,
        );
        try {
          return await run(signer.sign);
        } finally {
          signer.close();
        }
      } finally {
        checkpoint.close();
      }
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

    for (const role of ["voting", "canvass"] as const) {
      const { signerPath, checkpointPath } = files(role);
      if (!ledger?.snapshot()[role] && !exists(signerPath) && !exists(checkpointPath)) continue;
      if (!ledger || !pin?.acknowledged) throw Error("custody-mismatch");
      const current = await store.state();
      if (!current.frozen) throw Error("custody-mismatch");
      // Validate restart without requesting a signature or creating a file.
      await withSigner(
        role,
        current,
        ledger,
        () => {
          throw Error("custody-mismatch");
        },
        async () => undefined,
        false,
      );
    }

    return {
      store,
      async finish(head, operators) {
        const target = { size: head.size, root: head.root };
        const { voting, canvass, count, witness } = operators;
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
        // Only the acknowledged voting row determines the next statement.
        // Provision the canvass slot before allowing the ledger to request it.
        return withSigner(
          "voting",
          current,
          book,
          voting,
          async (signVoting) => {
            if (!book.snapshot().canvass)
              await prepareCanvass(target, book, "rehearsal", signVoting);
            return withSigner(
              "canvass",
              current,
              book,
              canvass,
              (signCanvass) =>
                prepareTally(target, book, "rehearsal", {
                  voting: signVoting,
                  canvass: signCanvass,
                  count,
                  witness,
                }),
              true,
            );
          },
          true,
        );
      },
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
