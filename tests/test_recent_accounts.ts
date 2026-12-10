import assert from "node:assert/strict";
import { recentAccounts } from "../remote/organizer/recent-accounts.ts";

function reference(n: number) {
  const bytes = Buffer.alloc(32);
  bytes.writeUInt32BE(n);
  return bytes.toString("base64url");
}

const first = reference(1);
const second = reference(2);
const epoch = recentAccounts(() => 0);
epoch.observe(first, -1);
assert.equal(epoch.recent(first), false);
epoch.observe(first, 0);
assert(epoch.recent(first));

let time = 10_000;
const { observe, recent } = recentAccounts(() => time);
assert.equal(recent(first), false);
observe(first, time);
observe(second, time - 900);
assert(recent(first));
assert(recent(second));
time++;
assert.equal(recent(second), false);
observe(second, time - 901);
assert.equal(recent(second), false);

// A later request from an older session neither displaces the newer sign-in
// nor refreshes its expiry. Reads also leave the sign-in timestamp alone.
observe(first, time);
observe(first, time - 500);
time += 900;
assert(recent(first));
observe(first, time - 900);
time++;
assert.equal(recent(first), false);

for (const bad of ["", "a".repeat(43), first + "=", first.slice(1)]) {
  observe(bad, time);
  assert.equal(recent(bad), false);
}
for (const bad of [NaN, Infinity, -1, time - 0.5, time + 1, Number.MAX_SAFE_INTEGER + 1]) {
  observe(first, bad);
  assert.equal(recent(first), false);
}
time++;
assert.equal(recent(first), false);

observe(first, time - 20);
const latest = time;
time--;
assert.equal(recent(first), false);
observe(second, time);
time = latest;
assert.equal(recent(first), false);
assert.equal(recent(second), false);
observe(first, time);
assert(recent(first));

for (const bad of [NaN, Infinity, -1, latest + 0.5, Number.MAX_SAFE_INTEGER + 1]) {
  time = bad;
  assert.equal(recent(first), false);
  observe(second, latest);
  time = latest;
  assert.equal(recent(first), false);
  assert.equal(recent(second), false);
  observe(first, time);
  assert(recent(first));
}

// Fill the cache. Only a newer sign-in moves an account to the back.
// An invalid observation must not evict a valid account.
const bounded = recentAccounts(() => time);
for (let n = 1; n <= 256; n++) bounded.observe(reference(n), time);
time++;
bounded.observe(first, time);
bounded.observe(second, time - 1);
bounded.observe(reference(257), time + 1);
assert(bounded.recent(second));
bounded.observe(reference(257), time);
assert(bounded.recent(first));
assert.equal(bounded.recent(second), false);
for (let n = 3; n <= 257; n++) assert(bounded.recent(reference(n)));

console.log("Recent organizer accounts respect sign-in age, clock rollback and bounded eviction.");
