// The supervisor keeps these three journals outside the recording backend.
// Reopening a stopped poll never reconstructs one copy from another.
import { lstatSync } from "node:fs";
import { join } from "node:path";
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

    let ledger: SQLiteCloseCustody | undefined;
    const pin = authority.closeBinding();
    if (pin || lstatSync(path, { throwIfNoEntry: false })) {
      ledger = own(openSqliteCloseCustody(path, trusted, authority));
      if (pin && pin.binding.id !== ledger.id) throw Error("custody-mismatch");
      // An acknowledged binding must still match the primary and every
      // journal row. Before acknowledgment only an empty ledger can exist.
      if (pin?.acknowledged) await bindClose(pin.binding.head, ledger);
      else if (ledger.snapshot().serial !== 0) throw Error("custody-mismatch");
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
          const create = !authority.closeBinding() && !lstatSync(path, { throwIfNoEntry: false });
          ledger = own(openSqliteCloseCustody(path, trusted, authority, create));
        }
        await bindClose(target, ledger);
        return prepareTally(target, ledger, "rehearsal", { voting, canvass, count, witness });
      },
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
