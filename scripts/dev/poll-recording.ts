// The supervisor keeps the custody journals and signer state outside the recording backend.
// Reopening a stopped poll never reconstructs one copy from another.
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { openCountSignerCheckpoint } from "../../remote/format2/count-signer-checkpoint.ts";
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
    const { bindClose, prepareTally } = store;
    if (!bindClose || !prepareTally) throw Error("custody-unsupported");

    const signerPath = join(folder, "voting-signer.sqlite");
    const checkpointPath = join(folder, "voting-checkpoint.sqlite");
    // Both files predate the first voting request. Once a request exists
    // even loss of both files together must stop a retry before dispatch.
    async function withSigner<T>(
      frozen: Head & { history: Buffer },
      book: SQLiteCloseCustody,
      key: Operators["voting"],
      run: (sign: Operators["voting"]) => Promise<T>,
      provision: boolean,
    ): Promise<T> {
      const create =
        provision && !book.snapshot().voting && !exists(signerPath) && !exists(checkpointPath);
      const checkpoint = openCountSignerCheckpoint(checkpointPath, create);
      try {
        const signer = await openVotingSigner(
          signerPath,
          checkpoint,
          {
            authority,
            ledger: book,
            writer,
            pins: trusted,
            frozen,
            mode: "rehearsal",
            keyDigest: votingKeyDigest,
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

    if (ledger?.snapshot().voting || exists(signerPath) || exists(checkpointPath)) {
      if (!ledger || !pin?.acknowledged) throw Error("custody-mismatch");
      const current = await store.state();
      if (!current.frozen) throw Error("custody-mismatch");
      // Validate restart without requesting a signature or creating a file.
      await withSigner(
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
        return withSigner(
          current,
          book,
          voting,
          (sign) =>
            prepareTally(target, book, "rehearsal", { voting: sign, canvass, count, witness }),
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
