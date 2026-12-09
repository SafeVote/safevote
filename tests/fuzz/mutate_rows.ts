// Edits to the parsed rows that need no key: anyone holding the public record
// could make them. Reordering, transplanting and replacing values, the witness
// and guardian sets, the totals and the pin.
import { W } from "../../remote/shared.ts";
import { kindOf, rowOf, rowsOf, type Change, type Doc, type Mutation } from "./doc.ts";
import type { Rng } from "./prng.ts";
import {
  clone,
  isDecimal,
  isGroup,
  isHex,
  isList,
  isProof,
  isText,
  listAt,
  parseRow,
  raw,
  slots,
  textAt,
  type Node,
  type Slot,
} from "./wire.ts";

const { P, Q, G } = W;
export const accept = (note: string): Change => ({ note, effect: "accept" });
export const reject = (note: string): Change => ({ note, effect: "reject" });
export const unknown = (note: string): Change => ({ note, effect: "unknown" });
const brief = (text: string): string =>
  JSON.stringify(text.length > 20 ? text.slice(0, 8) + "…" + text.slice(-4) : text);
const kinds = ["sv-box-1", "key", "cast", "close", "tally"];

/** A row index, with every kind of row equally likely. */
export function pickRow(doc: Doc, rng: Rng, among: readonly string[] = kinds): number | null {
  const present = among.filter((kind) => rowsOf(doc, kind).length);
  if (!present.length) return doc.rows.length ? rng.below(doc.rows.length) : null;
  return rng.pick(rowsOf(doc, rng.pick(present)));
}
const label = (doc: Doc, index: number): string =>
  `row ${index} (${kindOf(doc.rows[index]) || "?"})`;

/** One value of one row that satisfies a test, rows of every kind equally likely. */
export function pickSlot(
  doc: Doc,
  rng: Rng,
  test: (node: Node) => boolean,
  among: readonly string[] = kinds,
): { index: number; slot: Slot } | null {
  for (let attempt = 0; attempt < 12; attempt++) {
    const index = pickRow(doc, rng, among),
      row = index === null ? undefined : doc.rows[index];
    if (index === null || !isList(row)) continue;
    const found = slots(row).filter((slot) => test(slot.get()));
    if (found.length) return { index, slot: rng.pick(found) };
  }
  return null;
}
const where = (doc: Doc, found: { index: number; slot: Slot }): string =>
  `${label(doc, found.index)} at [${found.slot.path.join(",")}]`;

/** The number a wire group element stands for, or zero if it is not one. */
export const groupNumber = (node: Node): bigint =>
  isGroup(node) ? BigInt("0x" + node[0] + node[1]) : 0n;
const scalarNumber = (text: string): bigint => BigInt("0x" + text);
/** A 512-byte value on the wire, which need not be below p. */
export const wide = (value: bigint): Node => {
  const hex = value.toString(16).padStart(1024, "0");
  return [hex.slice(0, 512), hex.slice(512)];
};
/** A 32-byte value on the wire, which need not be below q. */
export const narrow = (value: bigint): string => value.toString(16).padStart(64, "0");

/** Group elements at and around every boundary the membership test has. */
export function strangeGroup(rng: Rng, old: bigint): [string, bigint] {
  const member = W.pow(G, 1n + rng.bigBelow(Q - 1n));
  return rng.pick<[string, bigint]>([
    ["zero", 0n],
    ["one", 1n],
    ["two", 2n],
    ["p - 1", P - 1n],
    ["p", P],
    ["p + 1", P + 1n],
    ["q", Q],
    ["2^4096 - 1", (1n << 4096n) - 1n],
    ["the generator", G],
    ["another subgroup member", member],
    ["its inverse", old > 0n && old < P ? W.pow(old, Q - 1n) : 1n],
    ["its negation p - x", (P - (old % P)) % P],
    ["itself times the generator", (old * G) % P],
    ["itself plus one", (old + 1n) % (1n << 4096n)],
  ]);
}
/** Scalars at and around q and the 32-byte limit. */
export function strangeScalar(rng: Rng, old: bigint): [string, bigint] {
  return rng.pick<[string, bigint]>([
    ["zero", 0n],
    ["one", 1n],
    ["q - 1", Q - 1n],
    ["q", Q],
    ["q + 1", Q + 1n],
    ["2^256 - 1", (1n << 256n) - 1n],
    ["itself plus one", (old + 1n) % (1n << 256n)],
    ["q minus itself", (Q - (old % Q)) % Q],
    ["a random scalar", rng.bigBelow(Q)],
  ]);
}
/** Decimal spellings at and across every width a counter might be stored in. */
export function strangeDecimal(rng: Rng, old: string): string {
  const n = /^[0-9]{1,10}$/.test(old) ? Number(old) : 0;
  return rng.pick([
    "0",
    "1",
    "2",
    "3",
    "4",
    String(n + 1),
    String(Math.max(0, n - 1)),
    "2147483647",
    "2147483648",
    "4294967294",
    "4294967295",
    "4294967296",
    "4294967297",
    "9007199254740991",
    "9007199254740992",
    "9007199254740993",
    "18446744073709551615",
    "18446744073709551616",
    "99999999999999999999",
    "0" + old,
    "00",
    "+" + old,
    "-" + old,
    "-0",
    old + ".0",
    old + "e0",
    " " + old,
    old + " ",
    "",
    "0x" + n.toString(16),
    n.toString(16).padStart(8, "0"),
    old.replace(/[0-9]/, (digit) => String.fromCharCode(0xff10 + Number(digit))),
    old.replace(/[0-9]/, (digit) => String.fromCharCode(0x0660 + Number(digit))),
  ]);
}
/** A wrong spelling of a hex string, by what kind of mistake it is. */
export function strangeHex(rng: Rng, old: string): [string, string] {
  const at = rng.below(Math.max(1, old.length)),
    digit = old[at] ?? "0",
    other = rng.pick(Array.from("0123456789abcdef").filter((c) => c !== digit));
  const upper = old.toUpperCase();
  return rng.pick<[string, string]>([
    ["change one digit", old.slice(0, at) + other + old.slice(at + 1)],
    ["write in upper case", upper === old ? old.slice(1) + "A" : upper],
    [
      "write one digit in upper case",
      old.replace(/[a-f]/, (c) => c.toUpperCase()) === old
        ? "A" + old.slice(1)
        : old.replace(/[a-f]/, (c) => c.toUpperCase()),
    ],
    ["drop the last digit of", old.slice(0, -1)],
    ["drop the first digit of", old.slice(1)],
    ["append a digit to", old + other],
    ["prepend a zero digit to", "0" + old],
    ["drop the last byte of", old.slice(0, -2)],
    ["append a zero byte to", old + "00"],
    ["prepend a zero byte to", "00" + old],
    ["prefix 0x in place of the first byte of", "0x" + old.slice(2)],
    ["prefix 0x to", "0x" + old],
    ["put the letter g into", old.slice(0, at) + "g" + old.slice(at + 1)],
    ["put a space into", old.slice(0, at) + " " + old.slice(at + 1)],
    ["put a NUL into", old.slice(0, at) + "\0" + old.slice(at + 1)],
    ["empty", ""],
    ["double", old + old],
    [
      "reverse",
      Array.from(old).toReversed().join("") === old
        ? other + old.slice(1)
        : Array.from(old).toReversed().join(""),
    ],
  ]);
}

const tallyParts = (doc: Doc): { row: Node[]; shares: Node[]; totals: Node[] } | undefined => {
  const row = rowOf(doc, "tally"),
    shares = listAt(row, 1),
    totals = listAt(row, 2);
  return row && shares && totals ? { row, shares, totals } : undefined;
};
const signatures = (doc: Doc): Node[] | undefined => listAt(rowOf(doc, "close"), 1);
/** Widths of the contests, blank included, from the header as it now stands. */
export function widths(doc: Doc): number[] {
  return (listAt(doc.rows[0], 1, 2) ?? []).map((contest) => (listAt(contest, 1)?.length ?? 0) + 1);
}

export const rowMutations: readonly Mutation[] = [
  {
    name: "drop-row",
    level: "rows",
    weight: 6,
    apply(doc, rng) {
      const index = pickRow(doc, rng);
      if (index === null) return null;
      const note = "drop " + label(doc, index);
      doc.rows.splice(index, 1);
      return reject(note);
    },
  },
  {
    name: "duplicate-row",
    level: "rows",
    weight: 5,
    apply(doc, rng) {
      const index = pickRow(doc, rng),
        row = index === null ? undefined : doc.rows[index];
      if (index === null || row === undefined) return null;
      const to = rng.pick([index + 1, doc.rows.length, rng.below(doc.rows.length + 1)]);
      const note = `copy ${label(doc, index)} to position ${to}`;
      doc.rows.splice(to, 0, clone(row));
      return reject(note);
    },
  },
  {
    name: "swap-rows",
    level: "rows",
    weight: 5,
    apply(doc, rng) {
      const a = pickRow(doc, rng);
      if (a === null || doc.rows.length < 2) return null;
      const b = rng.chance(1, 2)
        ? a + 1 < doc.rows.length
          ? a + 1
          : a - 1
        : (a + 1 + rng.below(doc.rows.length - 1)) % doc.rows.length;
      const x = doc.rows[a],
        y = doc.rows[b];
      if (x === undefined || y === undefined) return null;
      const note = `swap ${label(doc, a)} with ${label(doc, b)}`;
      doc.rows[a] = y;
      doc.rows[b] = x;
      return reject(note);
    },
  },
  {
    name: "move-row",
    level: "rows",
    weight: 5,
    apply(doc, rng) {
      const from = pickRow(doc, rng),
        close = rowsOf(doc, "close")[0];
      if (from === null || doc.rows.length < 2) return null;
      // Half the time the row is carried across the close.
      let to = rng.below(doc.rows.length - 1);
      if (close !== undefined && rng.chance(1, 2))
        to = from < close ? close : Math.max(0, close - 1);
      if (to >= from) to++;
      to = Math.min(to, doc.rows.length - 1);
      if (to === from) return null;
      const note = `move ${label(doc, from)} to position ${to}`;
      const [row] = doc.rows.splice(from, 1);
      if (row === undefined) return null;
      doc.rows.splice(to, 0, row);
      return reject(note);
    },
  },
  {
    name: "shuffle-rows",
    level: "rows",
    weight: 3,
    apply(doc, rng) {
      const kind = rng.pick(["key", "cast"]),
        indexes = rowsOf(doc, kind);
      if (indexes.length < 2) return null;
      const order = rng.shuffled(indexes);
      if (order.every((index, i) => index === indexes[i])) return null;
      const rows = order.map((index) => doc.rows[index] ?? "");
      for (const [i, index] of indexes.entries()) doc.rows[index] = rows[i] ?? "";
      return reject(`reorder the ${kind} rows as ${order.join(",")}`);
    },
  },
  {
    name: "append-row",
    level: "rows",
    weight: 4,
    apply(doc, rng) {
      const index = pickRow(doc, rng),
        copy = index === null ? undefined : doc.rows[index];
      const [what, row] = rng.pick<[string, Node]>([
        ["a copy of " + (index === null ? "nothing" : label(doc, index)), clone(copy ?? [])],
        ["an empty array", []],
        ["a tally with no fields", ["tally"]],
        ["a close with no signatures", ["close", []]],
        ["an empty cast", ["cast", [], []]],
        ["a key row for a made-up modulus", ["key", "f".repeat(512)]],
        ["a bare string", "tally"],
        ["a row of an unknown kind", ["audit", []]],
      ]);
      doc.rows.push(row);
      return reject(`append ${what} after the last row`);
    },
  },
  {
    name: "second-close",
    level: "rows",
    weight: 3,
    apply(doc, rng) {
      const close = rowsOf(doc, "close")[0],
        row = close === undefined ? undefined : doc.rows[close];
      if (close === undefined || row === undefined) return null;
      const casts = rowsOf(doc, "cast");
      const variant = rng.below(3);
      if (variant === 0) {
        doc.rows.splice(close + 1, 0, clone(row));
        return reject("repeat the close row straight after itself");
      }
      if (variant === 1) {
        const before = casts[0] ?? close;
        doc.rows.splice(before, 0, clone(row));
        return reject(`put a copy of the close row at position ${before}, before the casts`);
      }
      doc.rows[doc.rows.length - 1] = clone(row);
      return reject("replace the last row with a copy of the close row");
    },
  },
  {
    name: "tally-before-close",
    level: "rows",
    weight: 2,
    apply(doc) {
      const close = rowsOf(doc, "close")[0],
        tally = rowsOf(doc, "tally")[0];
      if (close === undefined || tally === undefined) return null;
      const x = doc.rows[close],
        y = doc.rows[tally];
      if (x === undefined || y === undefined) return null;
      doc.rows[close] = y;
      doc.rows[tally] = x;
      return reject("put the tally row before the close row");
    },
  },
  {
    name: "foreign-row",
    level: "rows",
    weight: 4,
    apply(doc, rng) {
      const kind = rng.pick(kinds),
        theirs = doc.donor.rows.filter((line) => line.startsWith(`["${kind}"`)),
        mine = rowsOf(doc, kind);
      if (!theirs.length) return null;
      const row = parseRow(rng.pick(theirs));
      if (mine.length && rng.chance(2, 3)) {
        const index = rng.pick(mine);
        doc.rows[index] = row;
        return reject(`replace ${label(doc, index)} with a ${kind} row of ${doc.donor.name}`);
      }
      const to = rng.below(doc.rows.length + 1);
      doc.rows.splice(to, 0, row);
      return reject(`insert a ${kind} row of ${doc.donor.name} at position ${to}`);
    },
  },
  {
    name: "edit-hex",
    level: "rows",
    weight: 9,
    apply(doc, rng) {
      const found = pickSlot(doc, rng, (node) => isHex(node) && node.length >= 16);
      const old = found?.slot.get();
      if (!found || !isText(old)) return null;
      const [what, text] = strangeHex(rng, old);
      if (text === old) return null;
      found.slot.set(text);
      return reject(`${what} ${brief(old)} in ${where(doc, found)}`);
    },
  },
  {
    name: "edit-group",
    level: "rows",
    weight: 6,
    apply(doc, rng) {
      const found = pickSlot(doc, rng, isGroup);
      if (!found) return null;
      const old = groupNumber(found.slot.get()),
        [what, value] = strangeGroup(rng, old);
      if (value === old) return null;
      found.slot.set(wide(value));
      return reject(`set the group element in ${where(doc, found)} to ${what}`);
    },
  },
  {
    name: "edit-scalar",
    level: "rows",
    weight: 6,
    apply(doc, rng) {
      const found = pickSlot(doc, rng, isProof),
        proof = found?.slot.get();
      if (!found || !isProof(proof)) return null;
      const side = rng.below(3);
      if (side === 2) {
        if (proof[0] === proof[1]) return null;
        found.slot.set([proof[1], proof[0]]);
        return reject(`swap challenge and response in ${where(doc, found)}`);
      }
      const old = scalarNumber(proof[side] ?? "0"),
        [what, value] = strangeScalar(rng, old);
      if (value === old) return null;
      found.slot.set(side === 0 ? [narrow(value), proof[1]] : [proof[0], narrow(value)]);
      return reject(
        `set the ${side === 0 ? "challenge" : "response"} in ${where(doc, found)} to ${what}`,
      );
    },
  },
  {
    name: "edit-decimal",
    level: "rows",
    weight: 8,
    apply(doc, rng) {
      const found = pickSlot(doc, rng, isDecimal),
        old = found?.slot.get();
      if (!found || !isText(old)) return null;
      const text = strangeDecimal(rng, old);
      if (text === old) return null;
      found.slot.set(text);
      return reject(
        `write ${JSON.stringify(text)} for ${JSON.stringify(old)} in ${where(doc, found)}`,
      );
    },
  },
  {
    name: "edit-kind",
    level: "rows",
    weight: 2,
    apply(doc, rng) {
      const index = pickRow(doc, rng),
        row = index === null ? undefined : doc.rows[index],
        old = kindOf(row);
      if (index === null || !isList(row) || !old) return null;
      const text = rng.pick(
        [
          ...kinds,
          old.toUpperCase(),
          old + " ",
          " " + old,
          "",
          old + "s",
          "sv-box-2",
          "sv-box-01",
        ].filter((kind) => kind !== old),
      );
      const note = `call ${label(doc, index)} ${JSON.stringify(text)}`;
      row[0] = text;
      return reject(note);
    },
  },
  {
    name: "edit-array",
    level: "rows",
    weight: 8,
    apply(doc, rng) {
      const found = pickSlot(doc, rng, (node) => isList(node)),
        list = found?.slot.get();
      if (!found || !isList(list)) return null;
      const before = JSON.stringify(list),
        at = rng.below(Math.max(1, list.length)),
        item = list[at];
      const variant = rng.below(8);
      let what: string;
      if (variant === 0 && list.length) {
        list.splice(at, 1);
        what = `drop item ${at} of`;
      } else if (variant === 1 && item !== undefined) {
        list.splice(at, 0, clone(item));
        what = `repeat item ${at} of`;
      } else if (variant === 2 && list.length > 1) {
        const other = (at + 1 + rng.below(list.length - 1)) % list.length,
          swapped = list[other];
        if (item === undefined || swapped === undefined) return null;
        list[at] = swapped;
        list[other] = item;
        what = `swap items ${at} and ${other} of`;
      } else if (variant === 3) {
        list.push(rng.pick<Node>(["", [], "0", clone(item ?? "")]));
        what = "append an item to";
      } else if (variant === 4 && list.length > 1) {
        list.reverse();
        what = "reverse";
      } else if (variant === 5) {
        list.length = 0;
        what = "empty";
      } else if (variant === 6) {
        found.slot.set([list]);
        what = "wrap in another array";
      } else {
        found.slot.set(item ?? "");
        what = "replace by its own item " + at;
      }
      if (JSON.stringify(found.slot.get()) === before) return null;
      // Some of these are harmless: two shares or two signatures in the other order.
      return unknown(`${what} the array in ${where(doc, found)}`);
    },
  },
  {
    name: "swap-shares",
    level: "rows",
    weight: 2,
    apply(doc) {
      const tally = tallyParts(doc);
      if (tally?.shares.length !== 2) return null;
      tally.shares.reverse();
      return accept("list the two guardian shares in the other order");
    },
  },
  {
    name: "permute-signatures",
    level: "rows",
    weight: 2,
    apply(doc, rng) {
      const list = signatures(doc);
      if (!list || list.length < 2) return null;
      const order = rng.shuffled(list);
      if (order.every((entry, i) => entry === list[i])) return null;
      list.splice(0, list.length, ...order);
      return accept("list the witness signatures in another order");
    },
  },
  {
    name: "drop-signature",
    level: "rows",
    weight: 3,
    apply(doc, rng) {
      const list = signatures(doc);
      if (!list?.length) return null;
      const keep = rng.pick([list.length - 1, 2, 1, 0].filter((count) => count < list.length)),
        valid = keep >= 3;
      while (list.length > keep) list.splice(rng.below(list.length), 1);
      const note = `keep only ${keep} witness signatures`;
      return valid ? accept(note) : reject(note);
    },
  },
  {
    name: "witness-duplicate",
    level: "rows",
    weight: 2,
    apply(doc, rng) {
      const list = signatures(doc);
      if (!list || list.length < 3) return null;
      const from = rng.below(list.length),
        entry = list[from];
      if (entry === undefined) return null;
      if (rng.chance(1, 2)) {
        list.push(clone(entry));
        return reject(`repeat witness signature ${from} as an extra entry`);
      }
      const to = (from + 1 + rng.below(list.length - 1)) % list.length;
      list[to] = clone(entry);
      return reject(`overwrite witness signature ${to} with a copy of signature ${from}`);
    },
  },
  {
    name: "witness-index",
    level: "rows",
    weight: 3,
    apply(doc, rng) {
      const list = signatures(doc);
      if (!list?.length) return null;
      const at = rng.below(list.length),
        entry = list[at],
        old = textAt(entry, 0);
      if (!isList(entry) || old === undefined) return null;
      const text = rng.pick(
        [
          "0",
          "1",
          "2",
          "3",
          "4",
          "5",
          "4294967295",
          "4294967296",
          "18446744073709551616",
          "99999999999999999999",
          "0" + old,
          "-1",
          "",
          old + ".0",
        ].filter((candidate) => candidate !== old),
      );
      entry[0] = text;
      return reject(
        `say witness signature ${at} is from index ${JSON.stringify(text)}, not ${old}`,
      );
    },
  },
  {
    name: "swap-tickets",
    level: "rows",
    weight: 3,
    casts: 1,
    apply(doc, rng) {
      const casts = rowsOf(doc, "cast");
      // An earlier edit of the same case may have withdrawn every cast.
      if (!casts.length) return null;
      const a = rng.pick(casts),
        row = doc.rows[a];
      if (!isList(row)) return null;
      const others = casts.filter((index) => index !== a);
      if (others.length && rng.chance(1, 2)) {
        const b = rng.pick(others),
          other = doc.rows[b];
        if (!isList(other)) return null;
        const part = rng.pick([1, 2]),
          x = row[part],
          y = other[part];
        if (x === undefined || y === undefined) return null;
        row[part] = y;
        other[part] = x;
        return reject(
          `swap the ${part === 1 ? "envelopes" : "tickets"} of ${label(doc, a)} and ${label(doc, b)}`,
        );
      }
      // A ticket that intake really signed, but for another slot or another election.
      const own = rng.chance(1, 2) && doc.base.receipts.length > 1,
        pool = own ? doc.base.receipts : doc.donor.receipts,
        current = JSON.stringify(row[2]),
        fresh = pool.filter((line) => line !== current);
      if (!fresh.length) return null;
      row[2] = parseRow(rng.pick(fresh));
      return reject(`give ${label(doc, a)} a ticket of ${own ? "another slot" : doc.donor.name}`);
    },
  },
  {
    name: "total-off-by-one",
    level: "rows",
    weight: 4,
    apply(doc, rng) {
      const tally = tallyParts(doc);
      if (!tally?.totals.length) return null;
      const at = rng.below(tally.totals.length),
        old = tally.totals[at];
      if (!isDecimal(old)) return null;
      const next = Number(old) > 0 && rng.chance(1, 2) ? Number(old) - 1 : Number(old) + 1;
      tally.totals[at] = String(next);
      return reject(`claim ${next} instead of ${old} for column ${at}`);
    },
  },
  {
    name: "total-shift",
    level: "rows",
    weight: 4,
    apply(doc, rng) {
      const tally = tallyParts(doc),
        sizes = widths(doc);
      if (!tally || !sizes.length) return null;
      const contest = rng.below(sizes.length),
        offset = sizes.slice(0, contest).reduce((sum, width) => sum + width, 0),
        width = sizes[contest] ?? 0;
      const donors = Array.from({ length: width }, (_, i) => offset + i).filter(
        (column) => isDecimal(tally.totals[column]) && Number(tally.totals[column]) > 0,
      );
      if (!donors.length || width < 2) return null;
      const from = rng.pick(donors),
        to = offset + ((from - offset + 1 + rng.below(width - 1)) % width);
      const a = tally.totals[from],
        b = tally.totals[to];
      if (!isDecimal(a) || !isDecimal(b)) return null;
      tally.totals[from] = String(Number(a) - 1);
      tally.totals[to] = String(Number(b) + 1);
      return reject(
        `move one vote from column ${from} to column ${to}, keeping the sum of contest ${contest}`,
      );
    },
  },
  {
    name: "totals-length",
    level: "rows",
    weight: 3,
    apply(doc, rng) {
      const tally = tallyParts(doc);
      if (!tally) return null;
      const variant = rng.below(5);
      if (variant === 0 && tally.totals.length) {
        tally.totals.pop();
        return reject("drop the last total");
      }
      if (variant === 1 && tally.totals.length) {
        tally.totals.shift();
        return reject("drop the first total");
      }
      if (variant === 2) {
        tally.totals.push("0");
        return reject("append a zero total");
      }
      if (variant === 3) {
        tally.totals.unshift("0");
        return reject("prepend a zero total");
      }
      tally.totals.length = 0;
      return reject("give no totals at all");
    },
  },
  {
    name: "guardian-index",
    level: "rows",
    weight: 3,
    apply(doc, rng) {
      const tally = tallyParts(doc);
      if (!tally?.shares.length) return null;
      const at = rng.below(tally.shares.length),
        share = tally.shares[at],
        old = textAt(share, 0);
      if (!isList(share) || old === undefined) return null;
      const text = rng.pick(
        [
          "0",
          "1",
          "2",
          "3",
          "4",
          "5",
          "01",
          "+" + old,
          old + " ",
          "4294967295",
          "4294967296",
          "4294967297",
          "",
        ].filter((candidate) => candidate !== old),
      );
      share[0] = text;
      return reject(`say share ${at} is from guardian ${JSON.stringify(text)}, not ${old}`);
    },
  },
  {
    name: "guardian-twice",
    level: "rows",
    weight: 2,
    apply(doc, rng) {
      const tally = tallyParts(doc);
      if (tally?.shares.length !== 2) return null;
      const from = rng.below(2),
        share = tally.shares[from];
      if (share === undefined) return null;
      tally.shares[1 - from] = clone(share);
      return reject(`use guardian share ${from} for both shares`);
    },
  },
  {
    name: "guardian-count",
    level: "rows",
    weight: 2,
    apply(doc, rng) {
      const tally = tallyParts(doc),
        first = tally?.shares[0];
      if (!tally || first === undefined) return null;
      if (rng.chance(1, 2)) {
        tally.shares.splice(rng.below(tally.shares.length), 1);
        return reject("give only one guardian share");
      }
      tally.shares.push(clone(first));
      return reject("give three guardian shares, the first one twice");
    },
  },
  {
    name: "factors-length",
    level: "rows",
    weight: 2,
    apply(doc, rng) {
      const tally = tallyParts(doc);
      if (!tally?.shares.length) return null;
      const at = rng.below(tally.shares.length),
        factors = listAt(tally.shares[at], 1),
        last = factors?.at(-1);
      if (!factors || last === undefined) return null;
      const variant = rng.below(3);
      if (variant === 0) {
        factors.pop();
        return reject(`drop the last factor of share ${at}`);
      }
      if (variant === 1) {
        factors.push(clone(last));
        return reject(`repeat the last factor of share ${at}`);
      }
      factors.length = 0;
      return reject(`give share ${at} no factors`);
    },
  },
  {
    name: "factor-transplant",
    level: "rows",
    weight: 3,
    apply(doc, rng) {
      const tally = tallyParts(doc),
        a = listAt(tally?.shares[0], 1),
        b = listAt(tally?.shares[1], 1);
      if (!a || !b || !a.length || a.length !== b.length) return null;
      const column = rng.below(a.length);
      if (rng.chance(1, 2)) {
        const x = a[column],
          y = b[column];
        if (x === undefined || y === undefined) return null;
        a[column] = y;
        b[column] = x;
        return reject(`swap the two guardians' factors for column ${column}`);
      }
      if (a.length < 2) return null;
      const other = (column + 1 + rng.below(a.length - 1)) % a.length,
        list = rng.pick([a, b]),
        x = list[column],
        y = list[other];
      if (x === undefined || y === undefined) return null;
      list[column] = y;
      list[other] = x;
      return reject(`swap one guardian's factors for columns ${column} and ${other}`);
    },
  },
  {
    name: "pin",
    level: "rows",
    weight: 4,
    apply(doc, rng) {
      const old = doc.pin,
        digit = old[0] === "0" ? "1" : "0";
      const [what, pin] = rng.pick([
        ["with its first digit changed", digit + old.slice(1)],
        ["in upper case", /[a-f]/.test(old) ? old.toUpperCase() : "A" + old.slice(1)],
        ["without its last digit", old.slice(0, -1)],
        ["with an extra digit", old + "0"],
        ["with a 0x prefix", "0x" + old],
        ["with a trailing space", old + " "],
        ["as the empty string", ""],
        ["as 64 zeros", "0".repeat(64)],
        ["of " + doc.donor.name, doc.donor.pin],
      ] as const);
      if (pin === old) return null;
      doc.pin = pin;
      return reject(`give both verifiers the pin ${what}`);
    },
  },
  {
    name: "receipt-edit",
    level: "rows",
    weight: 4,
    apply(doc, rng) {
      // With no receipt presented, the base's first one is presented and edited.
      const line = doc.base.receipts[0],
        ticket = doc.ticket ?? (line === undefined ? undefined : parseRow(line));
      if (!isList(ticket)) return null;
      const at = rng.below(Math.max(1, ticket.length)),
        old = ticket[at],
        names = ["pin", "slot", "time", "tracker", "signature"];
      if (!isText(old)) return null;
      const text =
        isDecimal(old) && !isHex(old, 32) ? strangeDecimal(rng, old) : strangeHex(rng, old)[1];
      if (text === old) return null;
      ticket[at] = text;
      doc.ticket = ticket;
      return reject(`present a receipt whose ${names[at] ?? "field"} reads ${brief(text)}`);
    },
  },
  {
    name: "receipt-shape",
    level: "rows",
    weight: 2,
    apply(doc, rng) {
      const line = doc.base.receipts[0] ?? doc.donor.receipts[0],
        ticket = doc.ticket ?? (line === undefined ? undefined : parseRow(line));
      if (!isList(ticket)) return null;
      const [what, next] = rng.pick<[string, Node]>([
        ["with four fields", ticket.slice(0, 4)],
        ["with six fields", [...ticket, "0"]],
        ["wrapped in an array", [ticket]],
        [
          "with a numeric slot",
          ticket.map((item, i) => (i === 1 && isText(item) ? raw(item) : item)),
        ],
        ["with a null signature", [...ticket.slice(0, 4), raw("null")]],
        ["as an empty array", []],
        ["as a string", "receipt"],
        ["with its fields reversed", ticket.toReversed()],
      ]);
      doc.ticket = next;
      return reject(`present a receipt ${what}`);
    },
  },
  {
    name: "receipt-foreign",
    level: "rows",
    weight: 2,
    apply(doc, rng) {
      if (!doc.donor.receipts.length) return null;
      doc.ticket = parseRow(rng.pick(doc.donor.receipts));
      return reject(`present a receipt of ${doc.donor.name}`);
    },
  },
];
