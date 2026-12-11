// The approval code covers the exact file, including its final LF.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { parseRoster, rosterBytes } from "../remote/format2/roster.ts";

const first = "06" + "09".repeat(31);
const second = "3f" + "f5".repeat(31);
const third = "f0" + "00".repeat(31);
const text = `safevote-test-roster-v1\n${first} east\n${second} west\n${third} east\n`;
const code = "ad7c9f66aa5320f02520dc28f4bcaed60826865cceed370bb87e77af92ad24d4";
const bytes = Buffer.from(text);
assert.equal(rosterBytes, 234);
assert.equal(bytes.length, rosterBytes);
assert.equal(hash("sha256", bytes), code);

// Keep neither the surrounding bytes nor a reference to the caller's storage.
const owner = Buffer.concat([Buffer.of(99), bytes, Buffer.of(98)]);
const parsed = parseRoster(owner.subarray(1, -1), code);
owner.fill(0);
assert.equal(parsed.code, code);
assert.deepEqual(parsed.registrations, [
  { handle: first, style: "east" },
  { handle: second, style: "west" },
  { handle: third, style: "east" },
]);
assert(Object.isFrozen(parsed));
assert(Object.isFrozen(parsed.registrations));
for (const row of parsed.registrations) assert(Object.isFrozen(row));

const refused = /^Error: invalid-roster$/;
for (const wrong of [
  "",
  code.slice(1),
  code + "0",
  code + "\n",
  code.toUpperCase(),
  "g" + code.slice(1),
  hash("sha256", text.trimEnd()),
  "0".repeat(64),
])
  assert.throws(() => parseRoster(bytes, wrong), refused);
for (const altered of [text.replace("east", "west"), text.replace(first, "11".repeat(32))])
  assert.throws(() => parseRoster(Buffer.from(altered), code), refused);

// A matching digest cannot turn a different grammar into a roster. Include
// bytes which a permissive seven-bit ASCII conversion would silently mask.
const highBit = Buffer.from(bytes);
highBit[0] = 0x80 | "s".charCodeAt(0);
for (const malformed of [
  Buffer.alloc(0),
  bytes.subarray(0, -1),
  Buffer.from(text + "\n"),
  Buffer.from(text.replaceAll("\n", "\r\n")),
  Buffer.from(text.replace("\n", "\r")),
  Buffer.from(text.replace("v1", "v2")),
  Buffer.from("\ufeff" + text),
  Buffer.from(text.replace(first, first.slice(1))),
  Buffer.from(text.replace(second, second.toUpperCase())),
  Buffer.from(text.replace(third, "g" + third.slice(1))),
  Buffer.from(text.replace(" east", "\teast")),
  Buffer.from(text.replace(" west", "  west")),
  Buffer.from(text.replace("east", "East")),
  Buffer.from(text.replace("west", "w\0st")),
  Buffer.from(text.replace(" west\n", " west ")),
  Buffer.from(text.replace("east", "ward")),
  Buffer.from(text.replace(`${third} east\n`, "")),
  Buffer.from(text + `${third} east\n`),
  highBit,
]) {
  const digest = hash("sha256", malformed);
  assert.throws(() => parseRoster(malformed, digest), refused);
}
const shared = new Uint8Array(new SharedArrayBuffer(bytes.length));
shared.set(bytes);
assert.throws(() => parseRoster(shared, code), refused);
console.log("Roster: exact bytes, independent approval code and immutable registrations checked.");
