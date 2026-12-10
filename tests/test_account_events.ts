// No browser or server. Each port models one window, including callbacks
// queued before the page was disposed.
import assert from "node:assert/strict";
import { accountEvents, type AccountEventPorts } from "../remote/organizer/account-events.ts";

const listeners = new Set<(data: unknown) => void>();
const sent: string[] = [];
function windowPorts() {
  let receive: (data: unknown) => void;
  let show: (persisted: boolean) => void;
  let stops = 0;
  let closes = 0;
  const ports: AccountEventPorts = {
    open(name, listener) {
      assert.equal(name, "safevote-organizer-account");
      receive = listener;
      listeners.add(listener);
      return {
        send(value) {
          sent.push(value);
          for (const other of listeners) if (other !== listener) other(value);
        },
        close() {
          closes++;
          listeners.delete(listener);
        },
      };
    },
    onPageShow(listener) {
      show = listener;
      return () => stops++;
    },
  };
  return {
    ports,
    message: (data: unknown) => receive(data),
    page: (persisted: boolean) => show(persisted),
    disposed: () => [stops, closes],
  };
}

const first = windowPorts();
const second = windowPorts();
let local = 0;
let remote = 0;
const a = accountEvents(() => local++, first.ports);
const b = accountEvents((...args) => {
  assert.deepEqual(args, []);
  remote++;
  b.notify(); // A shared cleanup path must not echo a received notice.
}, second.ports);
second.page(false);
for (const data of [undefined, null, true, "signed-in", { account: "example" }, ["invalidate"]])
  second.message(data);
assert.equal(remote, 0);
a.notify();
assert.deepEqual(sent, ["invalidate"]);
assert.deepEqual([local, remote], [0, 1]);
second.page(true);
assert.deepEqual([local, remote], [0, 2]);
b.notify();
assert.deepEqual([local, remote], [1, 2]);
b.close();
b.close();
b.notify();
second.message("invalidate");
second.page(true);
a.notify();
assert.deepEqual(sent, ["invalidate", "invalidate", "invalidate"]);
assert.deepEqual([local, remote], [1, 2]);
assert.deepEqual(second.disposed(), [1, 1]);
a.close();
assert.equal(listeners.size, 0);

// A restricted browser can refuse creation or delivery. Either way, the
// local transition finishes and restoring a cached page still invalidates.
for (const denied of ["open", "send"]) {
  const tab = windowPorts();
  let restores = 0;
  const events = accountEvents(() => restores++, {
    ...tab.ports,
    open() {
      if (denied === "open") throw Error("unavailable");
      return {
        send: () => {
          throw Error("unavailable");
        },
        close: () => {},
      };
    },
  });
  events.notify();
  assert.equal(restores, 0);
  tab.page(true);
  assert.equal(restores, 1);
  events.close();
}
console.log(
  "Organizer notices invalidate other windows and restored pages without sharing account data.",
);
