// Edits that need the authorities' keys: a voter re-signing a changed ballot,
// intake stamping other slots and times, witnesses sealing another list, guardians
// decrypting in another pair, organizers pinning another configuration. After the
// edit everything downstream is honestly re-signed, so the edited rule is the
// only one left to object.
import { B, W } from "../../remote/shared.ts";
import { admissible, rowsOf, type Change, type Doc, type Effect, type Mutation } from "./doc.ts";
import {
  aggregateOf,
  closeDigest,
  closeRow,
  effectiveBodies,
  guardianRows,
  repair,
  scalarFrom,
  shareFor,
  ticketFor,
  trackerOf,
  widthsOf,
  type Polynomial,
  type RepairFrom,
} from "./forge.ts";
import { groupNumber, narrow, strangeGroup, strangeScalar, wide } from "./mutate_rows.ts";
import type { Rng } from "./prng.ts";
import { signPss, type PssTweak, type RsaKey } from "./rsa.ts";
import {
  at,
  clone,
  isDecimal,
  isGroup,
  isHex,
  isList,
  isProof,
  listAt,
  raw,
  serialize,
  slots,
  textAt,
  type Node,
} from "./wire.ts";

const { Q } = W;
const uint = (text: string | undefined): number | undefined =>
  isDecimal(text) && Number(text) < 2 ** 32 ? Number(text) : undefined;
const rejected = (note: string): Change => ({ note, effect: "reject" });
const bytesOf = (hex: string): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(hex, "hex"));
const hexOf = (text: string): string => Buffer.from(text, "latin1").toString("hex");

// Number the tickets of the cast rows 0, 1, 2 and so on, in row order.
function renumber(doc: Doc): void {
  for (const [slot, index] of rowsOf(doc, "cast").entries()) {
    const ticket = listAt(doc.rows[index], 2);
    if (ticket && ticket.length > 1) ticket[1] = String(slot);
  }
}

// Re-sign from a stage onwards, then judge the record by the admission rules.
async function settle(
  doc: Doc,
  rng: Rng,
  note: string,
  from: RepairFrom = "tickets",
  envelopes: readonly number[] = [],
): Promise<Change> {
  const redone = await repair(doc, from, rng, envelopes);
  const whole = !/unreadable|unusable|no keys/.test(redone);
  const effect: Effect = !whole ? "unknown" : (await admissible(doc)) ? "accept" : "reject";
  return { note: `${note}; re-signed ${redone}`, effect };
}

// One cast row with its position among the casts.
function pickCast(
  doc: Doc,
  rng: Rng,
): { slot: number; index: number; row: Node[]; body: Node[]; ticket: Node[] } | null {
  const casts = rowsOf(doc, "cast");
  if (!casts.length) return null;
  const slot = rng.below(casts.length),
    index = casts[slot] ?? 0,
    row = doc.rows[index],
    body = listAt(row, 1, 0),
    ticket = listAt(row, 2);
  return isList(row) && body && ticket ? { slot, index, row, body, ticket } : null;
}
const personKey = (doc: Doc, modulus: string | undefined): RsaKey | undefined =>
  doc.world?.secrets.people.find((key) => key.modulus === modulus);

const tweaks: readonly (readonly [string, PssTweak])[] = [
  ["an empty salt", { saltLength: 0 }],
  ["a 20-byte salt", { saltLength: 20 }],
  ["a 31-byte salt", { saltLength: 31 }],
  ["a 33-byte salt", { saltLength: 33 }],
  ["the longest salt that fits", { saltLength: 222 }],
  ["trailer byte cc", { trailer: 0xcc }],
  ["trailer byte 00", { trailer: 0 }],
  ["the top bit of the encoded message set", { topBit: true }],
  ["separator byte 00", { separator: 0 }],
  ["separator byte 02", { separator: 2 }],
  ["a stray byte in the zero padding", { dirtyPadding: true }],
  ["the modulus added to it", { addModulus: true }],
];
// A signature that must not verify: malformed, by the wrong key or over the wrong
// message. Null when the chosen malformation happens to leave it unchanged.
function badSignature(
  rng: Rng,
  key: RsaKey,
  message: Uint8Array,
  others: readonly (readonly [string, RsaKey])[],
  decoys: readonly (readonly [string, Uint8Array])[],
): [string, string] | null {
  const variant = rng.below(4);
  if (variant === 0 && others.length) {
    const [who, other] = rng.pick(others);
    return other.modulus === key.modulus ? null : [`by ${who}`, signPss(other, message)];
  }
  if (variant === 1 && decoys.length) {
    const [what, decoy] = rng.pick(decoys);
    return [`over ${what}`, signPss(key, decoy)];
  }
  const [what, tweak] = rng.pick(tweaks),
    signature = signPss(key, message, tweak);
  return signature === signPss(key, message) ? null : [`with ${what}`, signature];
}

// The header's configuration, and its pin as written, literal tokens included.
const configOf = (doc: Doc): Node[] | undefined => listAt(doc.rows[0], 1);
async function repin(doc: Doc): Promise<void> {
  const config = at(doc.rows[0], 1);
  if (config !== undefined)
    doc.pin = W.hex(await B.hash("config", new TextEncoder().encode(serialize(config))));
}
// Pin the edited configuration and re-sign the rest. `valid` says whether the
// edit keeps the rules this file cannot read off the record, the guardians'
// proofs. Ballots are bound to the old pin, so only a record without casts can
// stay valid.
async function reseal(doc: Doc, rng: Rng, note: string, valid: boolean): Promise<Change> {
  await repin(doc);
  const redone = await repair(doc, "tickets", rng);
  const whole = !/unreadable|unusable|no keys/.test(redone);
  const sound = valid && (await structureOK(doc));
  const effect: Effect =
    !sound || rowsOf(doc, "cast").length ? "reject" : whole ? "accept" : "unknown";
  return { note: `${note}; new pin, re-signed ${redone}`, effect };
}
// The roll state after the key rows as written, without checking their shape.
async function rollState(keys: readonly string[]): Promise<string> {
  let state = await B.empty();
  for (const key of keys) state = await B.hash("key", state, bytesOf(key));
  return W.hex(state);
}
const printable = (rng: Rng, length: number): string => {
  const edge = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",
    inner = edge + " !#$%&'()*+,-./:;<=>?@[]^_`{|}~\\\"";
  return Array.from({ length }, (_, i) =>
    rng.pick(Array.from(i === 0 || i === length - 1 ? edge : inner)),
  ).join("");
};
const labelOK = (hex: string): boolean =>
  hex.length <= 616 &&
  /^(2[1-9a-f]|[3-6][0-9a-f]|7[0-9a-e])((2[0-9a-f]|[3-6][0-9a-f]|7[0-9a-e])*(2[1-9a-f]|[3-6][0-9a-f]|7[0-9a-e]))?$/.test(
    hex,
  );
const blank = hexOf("Leave blank");
// Whether contests of `[title, options]` satisfy the manifest rules.
function contestsOK(contests: readonly Node[]): boolean {
  const titles = contests.map((contest) => textAt(contest, 0) ?? "");
  let columns = 0;
  for (const contest of contests) {
    const options = (listAt(contest, 1) ?? []).map((option) =>
      typeof option === "string" ? option : "",
    );
    columns += options.length + 1;
    if (
      !isList(contest) ||
      contest.length !== 2 ||
      options.length < 2 ||
      options.length > 31 ||
      !options.every(labelOK) ||
      new Set([...options, blank]).size !== options.length + 1
    )
      return false;
  }
  return (
    contests.length >= 1 &&
    contests.length <= 16 &&
    columns <= 128 &&
    titles.every(labelOK) &&
    new Set(titles).size === titles.length
  );
}
const keyOK = (key: string | undefined): key is string =>
  isHex(key, 256) && parseInt(key.slice(0, 2), 16) >= 128 && parseInt(key.slice(-2), 16) % 2 === 1;
// Whether the header and the roll satisfy every rule that needs no proof: the
// fuzzer's own reading of the configuration rules, taken from the record as it stands.
async function structureOK(doc: Doc): Promise<boolean> {
  const config = configOf(doc);
  if (config?.length !== 10) return false;
  const witnesses = (listAt(config, 9) ?? []).map((key) => (typeof key === "string" ? key : "")),
    transport = (listAt(config, 7) ?? []).map((guardian) => textAt(guardian, 2) ?? ""),
    authorities = [textAt(config, 8) ?? "", ...witnesses, ...transport],
    keys = rowsOf(doc, "key").map((index) => textAt(doc.rows[index], 1) ?? ""),
    start = uint(textAt(config, 3)),
    stop = uint(textAt(config, 4)),
    eligible = uint(textAt(config, 5));
  return (
    isHex(textAt(config, 0), 32) &&
    labelOK(textAt(config, 1) ?? "") &&
    contestsOK(listAt(config, 2) ?? []) &&
    start !== undefined &&
    stop !== undefined &&
    start < stop &&
    eligible !== undefined &&
    eligible > 0 &&
    eligible === keys.length &&
    witnesses.length === 4 &&
    transport.length === 3 &&
    authorities.every(keyOK) &&
    new Set(authorities).size === authorities.length &&
    keys.every(
      (key, i) =>
        keyOK(key) && !authorities.includes(key) && (i === 0 || key > (keys[i - 1] ?? "")),
    ) &&
    textAt(config, 6) === (await rollState(keys))
  );
}
const sorted = (list: readonly string[]): string[] => list.toSorted();
const sumOf = (list: readonly bigint[]): bigint => list.reduce((total, x) => (total + x) % Q, 0n);
// A modulus-shaped value nobody holds a key for.
function shapedKey(rng: Rng, top: boolean, odd: boolean): string {
  const bytes = rng.bytes(256);
  bytes[0] = top ? (bytes[0] ?? 0) | 0x80 : (bytes[0] ?? 0) & 0x7f;
  bytes[255] = odd ? (bytes[255] ?? 0) | 1 : (bytes[255] ?? 0) & 0xfe;
  return W.hex(bytes);
}

export const insideMutations: readonly Mutation[] = [
  {
    name: "cast-spare",
    level: "rows",
    weight: 14,
    keys: true,
    spares: true,
    async apply(doc, rng) {
      const spares = (doc.base.inside?.ballots ?? []).filter((ballot) => ballot.role !== "cast"),
        close = rowsOf(doc, "close")[0],
        casts = rowsOf(doc, "cast");
      if (!spares.length || close === undefined) return null;
      const spare = rng.pick(spares),
        position = rng.chance(3, 4) ? casts.length : rng.below(casts.length + 1),
        before = casts[position - 1];
      // The previous admission's second keeps the times in order.
      const time =
        (before === undefined ? undefined : textAt(doc.rows[before], 2, 2)) ??
        textAt(doc.rows[0], 1, 3) ??
        "0";
      doc.rows.splice(casts[position] ?? close, 0, [
        "cast",
        clone(spare.envelope),
        [doc.pin, "0", time, spare.tracker, ""],
      ]);
      renumber(doc);
      return settle(
        doc,
        rng,
        `admit the spare ballot "${spare.role}" (person ${spare.person}, revision ${spare.revision}) as cast ${position}`,
      );
    },
  },
  {
    name: "cast-drop",
    level: "rows",
    weight: 6,
    keys: true,
    casts: 1,
    async apply(doc, rng) {
      const cast = pickCast(doc, rng);
      if (!cast) return null;
      doc.rows.splice(cast.index, 1);
      renumber(doc);
      return settle(doc, rng, `withdraw cast ${cast.slot} and renumber the rest`);
    },
  },
  {
    name: "cast-swap",
    level: "rows",
    weight: 6,
    keys: true,
    casts: 2,
    async apply(doc, rng) {
      const casts = rowsOf(doc, "cast");
      if (casts.length < 2) return null;
      const a = rng.below(casts.length),
        b = (a + 1 + rng.below(casts.length - 1)) % casts.length,
        i = casts[a] ?? 0,
        j = casts[b] ?? 0,
        x = doc.rows[i],
        y = doc.rows[j],
        p = listAt(x, 2),
        q = listAt(y, 2),
        inPlace = rng.chance(1, 2);
      if (x === undefined || y === undefined || !p || !q) return null;
      const [s, t] = [p[2], q[2]];
      if (inPlace && s !== undefined && t !== undefined) {
        p[2] = t;
        q[2] = s;
      }
      doc.rows[i] = y;
      doc.rows[j] = x;
      renumber(doc);
      return settle(
        doc,
        rng,
        `exchange casts ${a} and ${b}, ${inPlace ? "leaving the seconds in place" : "each with its second"}`,
      );
    },
  },
  {
    name: "cast-repeat",
    level: "rows",
    weight: 4,
    keys: true,
    casts: 1,
    async apply(doc, rng) {
      const cast = pickCast(doc, rng),
        close = rowsOf(doc, "close")[0];
      if (!cast || close === undefined) return null;
      const last = rng.chance(1, 2),
        copy = clone(cast.row),
        final = rowsOf(doc, "cast").at(-1),
        time = final === undefined ? undefined : textAt(doc.rows[final], 2, 2),
        ticket = listAt(copy, 2);
      // At the end the copy takes the last second, so only the repeat can be wrong.
      if (last && ticket && time !== undefined) ticket[2] = time;
      doc.rows.splice(last ? close : cast.index + 1, 0, copy);
      renumber(doc);
      return settle(
        doc,
        rng,
        `admit cast ${cast.slot} a second time, ${last ? "as the last cast" : "straight after itself"}`,
      );
    },
  },
  {
    name: "cast-time",
    level: "rows",
    weight: 9,
    keys: true,
    casts: 1,
    async apply(doc, rng) {
      const cast = pickCast(doc, rng),
        casts = rowsOf(doc, "cast"),
        start = uint(textAt(doc.rows[0], 1, 3)),
        stop = uint(textAt(doc.rows[0], 1, 4));
      const old = uint(textAt(cast?.ticket, 2));
      if (!cast || start === undefined || stop === undefined || old === undefined) return null;
      const second = (slot: number): number[] => {
        const time = uint(textAt(doc.rows[casts[slot] ?? -1], 2, 2));
        return time === undefined ? [] : [time - 1, time, time + 1];
      };
      const times = [
        start - 1,
        start,
        start + 1,
        stop - 2,
        stop - 1,
        stop,
        stop + 1,
        0,
        2 ** 32 - 1,
        old - 1,
        old + 1,
        2 ** 31 - 1,
        2 ** 31,
        ...second(cast.slot - 1),
        ...second(cast.slot + 1),
      ].filter((time) => time >= 0 && time < 2 ** 32 && time !== old);
      const time = rng.pick(times);
      cast.ticket[2] = String(time);
      return settle(doc, rng, `stamp cast ${cast.slot} at second ${time} instead of ${old}`);
    },
  },
  {
    name: "cast-slot",
    level: "rows",
    weight: 6,
    keys: true,
    casts: 1,
    async apply(doc, rng) {
      const cast = pickCast(doc, rng),
        count = rowsOf(doc, "cast").length;
      if (!cast) return null;
      const slot = rng.pick(
        [
          cast.slot + 1,
          cast.slot - 1,
          0,
          1,
          count,
          count + 1,
          2 ** 31,
          2 ** 32 - 2,
          2 ** 32 - 1,
        ].filter((candidate) => candidate >= 0 && candidate !== cast.slot),
      );
      cast.ticket[1] = String(slot);
      return settle(doc, rng, `stamp cast ${cast.slot} as slot ${slot}`);
    },
  },
  {
    name: "cast-relabel",
    level: "rows",
    weight: 6,
    keys: true,
    casts: 1,
    async apply(doc, rng) {
      const cast = pickCast(doc, rng),
        people = doc.world?.secrets.people ?? [];
      if (!cast) return null;
      if (rng.chance(1, 2)) {
        const old = uint(textAt(cast.body, 1));
        if (old === undefined) return null;
        const revision = rng.pick(
          [old + 1, old - 1, 0, 1, 2, 3, 2 ** 32 - 1].filter((r) => r >= 0 && r !== old),
        );
        cast.body[1] = String(revision);
        return settle(
          doc,
          rng,
          `relabel cast ${cast.slot} as revision ${revision}, keep its proofs and sign it again`,
          "tickets",
          [cast.index],
        );
      }
      const others = people.filter((key) => key.modulus !== textAt(cast.body, 0));
      if (!others.length) return null;
      const key = rng.pick(others);
      cast.body[0] = key.modulus;
      return settle(
        doc,
        rng,
        `relabel cast ${cast.slot} as person ${people.indexOf(key)}'s, keep its proofs and sign with that key`,
        "tickets",
        [cast.index],
      );
    },
  },
  {
    name: "cast-transplant",
    level: "rows",
    weight: 12,
    keys: true,
    casts: 1,
    async apply(doc, rng) {
      const cast = pickCast(doc, rng),
        contests = listAt(cast?.body, 2),
        world = doc.world;
      if (!cast || !contests?.length || !world) return null;
      const i = rng.below(contests.length),
        contest = listAt(contests[i]),
        bits = listAt(contest, 0);
      if (!contest || !bits || bits.length < 2) return null;
      const before = await trackerOf(doc.pin, cast.body);
      const j = rng.below(bits.length),
        k = (j + 1 + rng.below(bits.length - 1)) % bits.length,
        variant = rng.below(6);
      // Set when two ballots of one voter and revision were joined and one of them
      // was flawed somewhere: the joint may or may not have kept the flaw.
      let note: string,
        mixed = false;
      if (variant === 0) {
        const [x, y] = [bits[j], bits[k]];
        if (x === undefined || y === undefined) return null;
        bits[j] = y;
        bits[k] = x;
        note = `exchange options ${j} and ${k} of contest ${i}`;
      } else if (variant === 1 && contests.length > 1) {
        const other = (i + 1 + rng.below(contests.length - 1)) % contests.length,
          [x, y] = [contests[i], contests[other]];
        if (x === undefined || y === undefined) return null;
        contests[i] = y;
        contests[other] = x;
        note = `exchange contests ${i} and ${other}`;
      } else if (variant === 2) {
        const bit = listAt(bits[j]),
          [zero, one] = [bit?.[1], bit?.[2]];
        if (!bit || zero === undefined || one === undefined) return null;
        bit[1] = one;
        bit[2] = zero;
        note = `exchange the zero and one proofs of option ${j} in contest ${i}`;
      } else if (variant === 3) {
        const theirs = at(bits[k], 0);
        const bit = listAt(bits[j]);
        if (!bit || theirs === undefined) return null;
        bit[0] = clone(theirs);
        note = `give option ${j} of contest ${i} the ciphertext of option ${k}`;
      } else {
        // The same contest of another ballot. Proofs name the voter, revision and
        // contest, so a ballot of the same voter and revision donates validly.
        const known = (doc.base.inside?.ballots ?? []).filter(
            (ballot) => ballot.tracker !== before && listAt(ballot.envelope, 0, 2, i),
          ),
          twins = known.filter(
            (ballot) =>
              textAt(ballot.envelope, 0, 0) === textAt(cast.body, 0) &&
              textAt(ballot.envelope, 0, 1) === textAt(cast.body, 1),
          );
        if (!known.length) return null;
        const donor = rng.pick(twins.length && rng.chance(2, 3) ? twins : known),
          theirs = listAt(donor.envelope, 0, 2, i),
          sum = theirs?.[1];
        if (!theirs || sum === undefined) return null;
        if (variant === 4) {
          contests[i] = clone(theirs);
          note = `give contest ${i} the whole contest of the ballot "${donor.role}" (person ${donor.person}, revision ${donor.revision})`;
        } else {
          contest[1] = clone(sum);
          note = `give contest ${i} the sum proof of the ballot "${donor.role}" (person ${donor.person}, revision ${donor.revision})`;
        }
        const mine = before === undefined ? undefined : world.marks.get(before),
          after = await trackerOf(doc.pin, cast.body);
        if (variant === 4 && twins.includes(donor)) {
          if (
            mine &&
            before !== undefined &&
            after !== undefined &&
            doc.sound.has(before) &&
            doc.sound.has(donor.tracker)
          ) {
            world.marks.set(
              after,
              mine.map((mark, which) => (which === i ? (donor.marks[i] ?? mark) : mark)),
            );
            doc.sound.add(after);
          } else mixed = true;
        }
      }
      const change = await settle(
        doc,
        rng,
        `in cast ${cast.slot} ${note}, then sign it again`,
        "tickets",
        [cast.index],
      );
      return mixed ? { ...change, effect: "unknown" } : change;
    },
  },
  {
    name: "cast-edge",
    level: "rows",
    weight: 10,
    keys: true,
    casts: 1,
    async apply(doc, rng) {
      const cast = pickCast(doc, rng);
      if (!cast) return null;
      const places = slots(cast.body).filter((slot) => isGroup(slot.get()) || isProof(slot.get()));
      if (!places.length) return null;
      const place = rng.pick(places),
        old = place.get();
      let what: string;
      if (isGroup(old)) {
        const [name, value] = strangeGroup(rng, groupNumber(old));
        if (value === groupNumber(old)) return null;
        place.set(wide(value));
        what = `the group element at [${place.path.join(",")}] to ${name}`;
      } else if (isProof(old)) {
        const side = rng.below(2),
          before = BigInt("0x" + (old[side] ?? "0")),
          [name, value] = strangeScalar(rng, before);
        if (value === before) return null;
        place.set(side === 0 ? [narrow(value), old[1]] : [old[0], narrow(value)]);
        what = `the ${side === 0 ? "challenge" : "response"} at [${place.path.join(",")}] to ${name}`;
      } else return null;
      return settle(
        doc,
        rng,
        `in the body of cast ${cast.slot} set ${what}, then sign it again`,
        "tickets",
        [cast.index],
      );
    },
  },
  {
    name: "envelope-signature",
    level: "rows",
    weight: 8,
    keys: true,
    casts: 1,
    async apply(doc, rng) {
      const cast = pickCast(doc, rng),
        world = doc.world,
        key = personKey(doc, textAt(cast?.body, 0)),
        tracker = await trackerOf(doc.pin, cast?.body),
        foreign = await trackerOf(doc.donor.pin, cast?.body),
        envelope = listAt(cast?.row, 1);
      if (!cast || !world || !key || !envelope || tracker === undefined) return null;
      const people = world.secrets.people.map((other, index): [string, RsaKey] => [
        "person " + index,
        other,
      ]);
      const bad = badSignature(
        rng,
        key,
        bytesOf(tracker),
        [...people, ["the intake key", world.secrets.intake]],
        [
          ["the tracker read backwards", bytesOf(tracker).toReversed()],
          ["the tracker under another election's pin", bytesOf(foreign ?? "")],
          ["the tracker as hex text", new TextEncoder().encode(tracker)],
        ],
      );
      if (!bad) return null;
      envelope[1] = bad[1];
      return rejected(`sign the envelope of cast ${cast.slot} ${bad[0]}`);
    },
  },
  {
    name: "ticket-forge",
    level: "rows",
    weight: 8,
    keys: true,
    casts: 1,
    async apply(doc, rng) {
      const cast = pickCast(doc, rng),
        world = doc.world,
        slot = uint(textAt(cast?.ticket, 1)),
        time = uint(textAt(cast?.ticket, 2)),
        tracker = textAt(cast?.ticket, 3);
      if (
        !cast ||
        !world ||
        slot === undefined ||
        time === undefined ||
        !isHex(tracker, 32) ||
        !isHex(doc.pin, 32) ||
        !isHex(doc.donor.pin, 32)
      )
        return null;
      const intake = world.secrets.intake,
        variant = rng.below(4);
      if (variant === 0) {
        const other = rng.chance(1, 2)
          ? W.hex(rng.bytes(32))
          : rng.pick((doc.base.inside?.ballots ?? []).map((ballot) => ballot.tracker));
        if (other === tracker) return null;
        cast.row[2] = await ticketFor(doc.pin, slot, time, other, intake);
        return rejected(`give cast ${cast.slot} a signed ticket for another tracker`);
      }
      if (variant === 1) {
        const signed = await ticketFor(doc.donor.pin, slot, time, tracker, intake);
        const written = rng.chance(1, 2);
        if (written) signed[0] = doc.pin;
        else cast.ticket[0] = doc.donor.pin;
        if (written) cast.row[2] = signed;
        return rejected(
          written
            ? `give cast ${cast.slot} a ticket signed for another election's pin`
            : `write another election's pin into the ticket of cast ${cast.slot}`,
        );
      }
      const message = await B.hash(
        "accepted",
        bytesOf(doc.pin),
        W.word(slot),
        W.word(time),
        bytesOf(tracker),
      );
      const bad = badSignature(
        rng,
        intake,
        message,
        world.secrets.witnesses.map((key, index): [string, RsaKey] => ["witness " + index, key]),
        [
          [
            "the same statement for the next slot",
            await B.hash(
              "accepted",
              bytesOf(doc.pin),
              W.word((slot + 1) % 2 ** 32),
              W.word(time),
              bytesOf(tracker),
            ),
          ],
        ],
      );
      if (!bad) return null;
      cast.ticket[4] = bad[1];
      return rejected(`sign the ticket of cast ${cast.slot} ${bad[0]}`);
    },
  },
  {
    name: "close-signers",
    level: "rows",
    weight: 7,
    keys: true,
    async apply(doc, rng) {
      const world = doc.world,
        index = rowsOf(doc, "close")[0],
        digest = await closeDigest(doc.pin, doc.rows);
      if (!world || index === undefined || !digest) return null;
      const signers = rng.pick([
        [0, 1, 2],
        [3, 2, 1, 0],
        [1, 3, 2],
        [0, 1, 2, 3],
        [2, 3, 0],
        [3, 0, 1],
        [0, 1],
        [2],
        [],
        [0, 1, 2, 3, 0],
        [0, 0, 1],
        [1, 2, 2, 3],
        [3, 3, 3],
        [0, 1, 4],
        [4, 5, 6],
        [1, 2, 3, 4],
        [0, 1, 2, 4294967295],
      ]);
      const valid =
        signers.length >= 3 &&
        signers.length <= 4 &&
        new Set(signers).size === signers.length &&
        signers.every((signer) => signer < 4);
      doc.rows[index] = closeRow(digest, world.secrets.witnesses, signers);
      if (valid) world.signers = signers;
      return {
        note: `have the close signed by witnesses [${signers.join(",")}], each index by key index mod 4`,
        effect: valid ? "accept" : "reject",
      };
    },
  },
  {
    name: "close-signature",
    level: "rows",
    weight: 7,
    keys: true,
    async apply(doc, rng) {
      const world = doc.world,
        list = listAt(doc.rows[rowsOf(doc, "close")[0] ?? -1], 1),
        digest = await closeDigest(doc.pin, doc.rows),
        other = await closeDigest(doc.pin, doc.rows.slice(0, rowsOf(doc, "cast").at(-1) ?? 1)),
        foreign = await closeDigest(doc.donor.pin, doc.rows);
      if (!world || !list?.length || !digest) return null;
      const real = W.hex(digest),
        position = rng.below(list.length),
        entry = listAt(list[position]),
        signer = uint(textAt(entry, 0)),
        key = world.secrets.witnesses[signer ?? -1];
      if (!entry || signer === undefined || !key) return null;
      const decoys: [string, Uint8Array][] = [
        ["the close of a record one cast shorter", other ?? digest],
        ["the same close under another election's pin", foreign ?? digest],
        ["the close digest read backwards", digest.toReversed()],
      ];
      const bad = badSignature(
        rng,
        key,
        digest,
        [
          ["the intake key", world.secrets.intake],
          ...world.secrets.witnesses.map((witness, index): [string, RsaKey] => [
            "witness " + index,
            witness,
          ]),
        ],
        decoys.filter((decoy) => W.hex(decoy[1]) !== real),
      );
      if (!bad) return null;
      entry[1] = bad[1];
      return rejected(`sign entry ${position} of the close, for witness ${signer}, ${bad[0]}`);
    },
  },
  {
    name: "tally-pair",
    level: "rows",
    weight: 8,
    keys: true,
    async apply(doc, rng) {
      const world = doc.world,
        index = rowsOf(doc, "tally")[0],
        widths = widthsOf(doc.rows[0]),
        digest = await closeDigest(doc.pin, doc.rows),
        totals = listAt(doc.rows[index ?? -1], 2);
      if (!world || index === undefined || !widths || !digest || !totals) return null;
      const aggregate = aggregateOf(effectiveBodies(doc.rows), widths);
      if (!aggregate) return null;
      const pair = rng.pick([
        [1, 2],
        [2, 1],
        [1, 3],
        [3, 1],
        [2, 3],
        [3, 2],
        [1, 1],
        [3, 3],
        [0, 1],
        [2, 0],
        [4, 1],
        [3, 4],
        [0, 4],
        [2],
        [1, 2, 3],
        [],
        [4294967297, 2],
      ]);
      const shares: Node[] = [];
      for (const guardian of pair)
        shares.push(await shareFor(world.secrets.guardians, guardian, digest, aggregate, rng));
      const valid = pair.length === 2 && pair[0] !== pair[1] && pair.every((i) => i >= 1 && i <= 3);
      doc.rows[index] = ["tally", shares, totals];
      if (valid) world.pair = pair;
      return {
        note: `have guardians [${pair.join(",")}] decrypt, each with the share its index would hold`,
        effect: valid ? "accept" : "reject",
      };
    },
  },
  {
    name: "share-outside",
    level: "rows",
    weight: 5,
    keys: true,
    async apply(doc, rng) {
      const world = doc.world,
        index = rowsOf(doc, "tally")[0],
        widths = widthsOf(doc.rows[0]),
        digest = await closeDigest(doc.pin, doc.rows),
        totals = listAt(doc.rows[index ?? -1], 2);
      if (!world || index === undefined || !widths || !digest || !totals) return null;
      const aggregate = aggregateOf(effectiveBodies(doc.rows), widths);
      if (!aggregate?.length) return null;
      const which = rng.below(world.pair.length),
        column = rng.below(aggregate.length);
      const shares: Node[] = [];
      for (const [position, guardian] of world.pair.entries())
        shares.push(
          await shareFor(
            world.secrets.guardians,
            guardian,
            digest,
            aggregate,
            rng,
            position === which ? column : -1,
          ),
        );
      doc.rows[index] = ["tally", shares, totals];
      return rejected(
        `have guardian ${world.pair[which] ?? 0} negate the factor of column ${column} out of the subgroup, under a proof that verifies`,
      );
    },
  },
  {
    name: "stale-seal",
    level: "rows",
    weight: 5,
    keys: true,
    casts: 1,
    async apply(doc, rng) {
      const close = rowsOf(doc, "close")[0],
        tally = rowsOf(doc, "tally")[0],
        last = rowsOf(doc, "cast").at(-1),
        oldClose = doc.rows[close ?? -1],
        oldTally = doc.rows[tally ?? -1];
      if (
        close === undefined ||
        tally === undefined ||
        last === undefined ||
        oldClose === undefined ||
        oldTally === undefined ||
        last > close ||
        close > tally
      )
        return null;
      const keptClose = clone(oldClose),
        keptTally = clone(oldTally);
      doc.rows.splice(last, 1);
      const redone = await repair(doc, "tickets", rng),
        keepClose = rng.chance(1, 2);
      if (keepClose) doc.rows[close - 1] = keptClose;
      else doc.rows[tally - 1] = keptTally;
      return rejected(
        `withdraw the last cast and re-sign ${redone}, but keep the old ${keepClose ? "close" : "tally"} row`,
      );
    },
  },
  {
    name: "receipt-forge",
    level: "rows",
    weight: 6,
    keys: true,
    async apply(doc, rng) {
      const world = doc.world,
        casts = rowsOf(doc, "cast"),
        start = uint(textAt(doc.rows[0], 1, 3)),
        stop = uint(textAt(doc.rows[0], 1, 4));
      if (!world || start === undefined || stop === undefined || !isHex(doc.pin, 32)) return null;
      const slot = rng.pick([
          ...casts.keys(),
          casts.length,
          casts.length + 1,
          2 ** 31,
          2 ** 32 - 1,
        ]),
        row = doc.rows[casts[slot] ?? -1],
        there = uint(textAt(row, 2, 2)),
        tracker = rng.pick([
          textAt(row, 2, 3) ?? W.hex(rng.bytes(32)),
          W.hex(rng.bytes(32)),
          ...(doc.base.inside?.ballots ?? []).map((ballot) => ballot.tracker),
        ]),
        time = rng.pick(
          [there ?? start, there ?? start, start, stop - 1, start - 1, stop].filter(
            (second) => second >= 0 && second < 2 ** 32,
          ),
        );
      doc.ticket = await ticketFor(doc.pin, slot, time, tracker, world.secrets.intake);
      return {
        note: `present a receipt that intake really signed for slot ${slot}, second ${time}, tracker ${tracker.slice(0, 8)}…`,
        effect: time >= start && time < stop ? "accept" : "reject",
      };
    },
  },
  {
    name: "config-label",
    level: "rows",
    weight: 8,
    keys: true,
    empty: true,
    async apply(doc, rng) {
      const config = configOf(doc),
        contests = listAt(config, 2);
      if (!config || !contests?.length) return null;
      const length = rng.pick([
        1, 2, 3, 7, 8, 9, 23, 24, 55, 56, 57, 63, 64, 65, 119, 120, 307, 308,
      ]);
      const [what, label] = rng.pick<[string, string]>([
        [`${length} random printable characters`, hexOf(printable(rng, length))],
        [`${length} random printable characters`, hexOf(printable(rng, length))],
        [`${length} random printable characters`, hexOf(printable(rng, length))],
        ["309 characters", hexOf("a".repeat(309))],
        ["nothing", ""],
        ["a single space", "20"],
        ["a leading space", hexOf(" x")],
        ["a trailing space", hexOf("x ")],
        ["an inner space", hexOf("x y")],
        ["a DEL character", hexOf("x\u007fy")],
        ["a unit separator", "1f"],
        ["a tab", hexOf("x\ty")],
        ["a NUL", hexOf("x\0y")],
        ["a lone NUL", "00"],
        ["é as UTF-8", "636166c3a9"],
        ["é as Latin-1", "636166e9"],
        ["a lone continuation byte", "80"],
        ["a truncated UTF-8 sequence", "78c3"],
        ["a UTF-8 encoded surrogate", "eda080"],
        ["an overlong slash", "c0af"],
        ["a byte order mark", "efbbbf78"],
        ["an odd number of hex digits", "616"],
        ["upper-case hex", "4A"],
        ["text that is not hex", hexOf("x").replace("7", "g")],
        ["the reserved words Leave blank", blank],
        ["leave blank in lower case", hexOf("leave blank")],
        ["Leave blank and a trailing space", hexOf("Leave blank ")],
        ["a tilde", "7e"],
        ["the election's own title", textAt(config, 1) ?? ""],
        ["an exclamation mark", "21"],
      ]);
      const target = rng.below(3),
        i = rng.below(contests.length),
        contest = listAt(contests[i]),
        options = listAt(contest, 1);
      let where: string;
      if (target === 0 || !contest || !options?.length) {
        config[1] = label;
        where = "the election title";
      } else if (target === 1) {
        contest[0] = label;
        where = `the title of contest ${i}`;
      } else {
        const j = rng.below(options.length);
        options[j] = label;
        where = `option ${j} of contest ${i}`;
      }
      const valid = labelOK(textAt(config, 1) ?? "") && contestsOK(contests);
      return reseal(doc, rng, `set ${where} to ${what}`, valid);
    },
  },
  {
    name: "config-shape",
    level: "rows",
    weight: 5,
    keys: true,
    empty: true,
    async apply(doc, rng) {
      const config = configOf(doc);
      if (!config) return null;
      const shape = rng.pick([
        [2],
        [1],
        [3],
        [31],
        [32],
        [0],
        [2, 2],
        [],
        [2, 31],
        [31, 31, 31, 28, 2],
        [31, 31, 31, 29, 2],
        [31, 31, 31, 31],
        [31, 31, 31, 31, 2],
        Array.from({ length: 16 }, () => 2),
        Array.from({ length: 17 }, () => 2),
        Array.from({ length: 16 }, () => 7),
        [8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 2],
      ]);
      const contests = shape.map((count, i): Node => [
        hexOf("Contest " + (i + 1)),
        Array.from({ length: count }, (_, j) => hexOf("Option " + (j + 1))),
      ]);
      config[2] = contests;
      return reseal(
        doc,
        rng,
        `give the election contests with [${shape.join(",")}] options`,
        contestsOK(contests),
      );
    },
  },
  {
    name: "config-window",
    level: "rows",
    weight: 5,
    keys: true,
    empty: true,
    async apply(doc, rng) {
      const config = configOf(doc),
        old = uint(textAt(config, 3)) ?? 0;
      if (!config) return null;
      const [start, stop] = rng.pick<[string, string]>([
        ["0", "1"],
        ["0", "4294967295"],
        ["4294967294", "4294967295"],
        ["2147483647", "2147483648"],
        [String(old), String(old + 1)],
        [String(old), String(old)],
        [String(old + 1), String(old)],
        ["0", "0"],
        ["4294967295", "4294967295"],
        ["4294967295", "4294967296"],
        ["0", "4294967296"],
        ["4294967296", "4294967297"],
        ["1", "0"],
        ["00", "1"],
        ["0", "01"],
        ["", "1"],
        ["0", "18446744073709551616"],
      ]);
      config[3] = start;
      config[4] = stop;
      const a = uint(start),
        b = uint(stop);
      return reseal(
        doc,
        rng,
        `open the window at ${JSON.stringify(start)} and close it at ${JSON.stringify(stop)}`,
        a !== undefined && b !== undefined && a < b,
      );
    },
  },
  {
    name: "config-roll",
    level: "rows",
    weight: 9,
    keys: true,
    empty: true,
    async apply(doc, rng) {
      const config = configOf(doc),
        world = doc.world,
        rows = rowsOf(doc, "key"),
        first = rows[0],
        keys = rows.map((index) => textAt(doc.rows[index], 1) ?? "");
      if (!config || !world || first === undefined) return null;
      const authorities: [string, string][] = [
        ["the intake key", world.secrets.intake.modulus],
        ...world.secrets.witnesses.map((key, i): [string, string] => [
          "witness key " + i,
          key.modulus,
        ]),
        ...world.secrets.transport.map((key, i): [string, string] => [
          "transport key " + i,
          key.modulus,
        ]),
      ];
      const variant = rng.below(10);
      let next: string[], note: string, valid: boolean, count: string | undefined;
      if (variant === 0) {
        next = sorted([...keys, shapedKey(rng, true, true)]);
        [note, valid] = ["enrol one more key", true];
      } else if (variant === 1 && keys.length > 1) {
        next = keys.toSpliced(rng.below(keys.length), 1);
        [note, valid] = ["strike one key from the roll", true];
      } else if (variant === 2 && keys.length > 1) {
        next = keys.toReversed();
        [note, valid] = ["list the roll in descending order", false];
      } else if (variant === 3) {
        next = sorted([...keys, rng.pick(keys)]);
        [note, valid] = ["list one roll key twice", false];
      } else if (variant === 4) {
        const [who, key] = rng.pick(authorities);
        next = sorted([...keys, key]);
        [note, valid] = [`enrol ${who}`, false];
      } else if (variant === 5) {
        const top = rng.chance(1, 2);
        next = sorted([...keys, shapedKey(rng, !top, top)]);
        [note, valid] = [`enrol a key with its ${top ? "low" : "top"} bit clear`, false];
      } else if (variant === 6) {
        next = sorted([...keys, shapedKey(rng, true, true)]);
        const [lower, higher] = [next[0], next[1]];
        if (lower === undefined || higher === undefined) return null;
        next[0] = higher;
        next[1] = lower;
        [note, valid] = ["enrol one more key and list the first two out of order", false];
      } else if (variant === 7) {
        next = keys;
        count = String(
          rng.pick(
            [0, keys.length + 1, keys.length - 1, 2 ** 32 - 1].filter(
              (n) => n >= 0 && n !== keys.length,
            ),
          ),
        );
        [note, valid] = [`declare ${count} eligible keys for a roll of ${keys.length}`, false];
      } else if (variant === 8) {
        next = sorted([...keys, shapedKey(rng, true, true)]);
        count = String(keys.length);
        [note, valid] = ["enrol one more key than the declared count", false];
      } else {
        next = sorted([...keys, shapedKey(rng, true, true)]);
        const state = textAt(config, 6);
        if (state === undefined) return null;
        doc.rows.splice(first, rows.length, ...next.map((key): Node => ["key", key]));
        config[5] = String(next.length);
        return reseal(doc, rng, "enrol one more key under the old roll hash", false);
      }
      doc.rows.splice(first, rows.length, ...next.map((key): Node => ["key", key]));
      config[5] = count ?? String(next.length);
      // With a short count the hash covers only the keys that are counted.
      config[6] = await rollState(
        count === String(keys.length) ? next.slice(0, keys.length) : next,
      );
      return reseal(doc, rng, `${note}, with the roll hash to match`, valid);
    },
  },
  {
    name: "config-keys",
    level: "rows",
    weight: 7,
    keys: true,
    empty: true,
    async apply(doc, rng) {
      const config = configOf(doc),
        world = doc.world,
        witnesses = listAt(config, 9),
        guardians = listAt(config, 7),
        transport = (i: number): Node[] | undefined => listAt(guardians?.[i]);
      if (!config || !world || witnesses?.length !== 4 || guardians?.length !== 3) return null;
      const i = rng.below(4),
        j = (i + 1 + rng.below(3)) % 4,
        a = witnesses[i],
        b = witnesses[j],
        x = world.secrets.witnesses[i],
        y = world.secrets.witnesses[j],
        spare = world.secrets.people.at(-1),
        g = rng.below(3),
        first = transport(g),
        second = transport((g + 1) % 3),
        roll = textAt(doc.rows[rowsOf(doc, "key")[0] ?? -1], 1);
      if (a === undefined || b === undefined || !x || !y || !spare || !first || !second)
        return null;
      const variant = rng.below(13);
      let note: string,
        valid = false;
      if (variant === 0) {
        witnesses[i] = b;
        witnesses[j] = a;
        world.secrets.witnesses[i] = y;
        world.secrets.witnesses[j] = x;
        [note, valid] = [`exchange witness keys ${i} and ${j}`, true];
      } else if (variant === 1) {
        witnesses[i] = spare.modulus;
        world.secrets.witnesses[i] = spare;
        [note, valid] = [`replace witness key ${i} with a new key`, true];
      } else if (variant === 2) {
        config[8] = spare.modulus;
        world.secrets.intake = spare;
        [note, valid] = ["replace the intake key with a new key", true];
      } else if (variant === 3) {
        witnesses[i] = b;
        note = `use witness key ${j} for witness ${i} as well`;
      } else if (variant === 4) {
        config[8] = a;
        note = `use witness key ${i} as the intake key`;
      } else if (variant === 5) {
        first[2] = config[8] ?? "";
        note = `use the intake key as transport key ${g}`;
      } else if (variant === 6) {
        first[2] = second[2] ?? "";
        note = `give two guardians the same transport key`;
      } else if (variant === 7) {
        first[2] = a;
        note = `use witness key ${i} as transport key ${g}`;
      } else if (variant === 8 && roll !== undefined) {
        const place = rng.below(3);
        if (place === 0) config[8] = roll;
        else if (place === 1) witnesses[i] = roll;
        else first[2] = roll;
        note = `use the first roll key as ${["the intake key", "witness key " + i, "transport key " + g][place] ?? ""}`;
      } else if (variant === 9) {
        const top = rng.chance(1, 2),
          key = shapedKey(rng, !top, top),
          place = rng.below(3);
        if (place === 0) config[8] = key;
        else if (place === 1) witnesses[i] = key;
        else first[2] = key;
        note = `give ${["intake", "witness " + i, "guardian " + (g + 1) + "'s transport"][place] ?? ""} a key with its ${top ? "low" : "top"} bit clear`;
      } else if (variant === 10) {
        witnesses.pop();
        note = "name only three witnesses";
      } else if (variant === 11) {
        witnesses.push(spare.modulus);
        note = "name five witnesses";
      } else {
        const key = shapedKey(rng, true, true);
        first[2] = key;
        [note, valid] = [`replace transport key ${g} with a new key`, true];
      }
      return reseal(doc, rng, note, valid);
    },
  },
  {
    name: "config-guardians",
    level: "rows",
    weight: 9,
    keys: true,
    empty: true,
    async apply(doc, rng) {
      const config = configOf(doc),
        world = doc.world,
        epoch = textAt(config, 0),
        guardians = listAt(config, 7);
      if (!config || !world || !isHex(epoch, 32) || guardians?.length !== 3) return null;
      const fresh = (): bigint => scalarFrom(rng),
        constants = [fresh(), fresh(), fresh()],
        slopes = [fresh(), fresh(), fresh()];
      // Choose the third guardian's constant so that a + b·index is zero.
      const vanish = (index: bigint): void => {
        constants[2] =
          (3n * Q - (constants[0] ?? 0n) - (constants[1] ?? 0n) - ((index * sumOf(slopes)) % Q)) %
          Q;
      };
      const variant = rng.below(16);
      let note: string,
        valid = false,
        rebuilt = true,
        outside: [number, number] | undefined;
      if (variant === 0) [note, valid] = ["run a fresh key ceremony", true];
      else if (variant >= 14) {
        outside = [rng.below(3), variant - 14];
        note = `run a ceremony where guardian ${outside[0] + 1} negates a commitment out of the subgroup, under a proof that verifies`;
      } else if (variant === 1) {
        vanish(0n);
        note = "run a ceremony whose election key is the identity";
      } else if (variant === 2) {
        slopes[2] = (2n * Q - (slopes[0] ?? 0n) - (slopes[1] ?? 0n)) % Q;
        note = "run a ceremony whose slope product is the identity";
      } else if (variant <= 5) {
        vanish(BigInt(variant - 2));
        note = `run a ceremony whose guardian ${variant - 2} holds a zero share`;
      } else if (variant === 6) {
        vanish(4n);
        [note, valid] = ["run a ceremony where a fourth guardian would hold a zero share", true];
      } else if (variant === 7) {
        constants[1] = constants[0] ?? 0n;
        note = "run a ceremony where two guardians commit to the same constant";
      } else if (variant === 8) {
        slopes[0] = constants[0] ?? 0n;
        note = "run a ceremony where one guardian commits to the same constant and slope";
      } else if (variant === 9) {
        const zero = rng.below(2);
        (zero ? slopes : constants)[rng.below(3)] = 0n;
        note = `run a ceremony where one ${zero ? "slope" : "constant"} is zero`;
      } else {
        rebuilt = false;
        const i = rng.below(3),
          j = (i + 1 + rng.below(2)) % 3,
          a = listAt(guardians[i]),
          b = listAt(guardians[j]);
        if (!a || !b || a.length !== 3 || b.length !== 3) return null;
        if (variant === 10) {
          const [x, y] = [a[0], a[1]];
          if (x === undefined || y === undefined) return null;
          a[0] = y;
          a[1] = x;
          note = `exchange guardian ${i + 1}'s constant and slope commitments`;
        } else if (variant === 11) {
          guardians[i] = b;
          guardians[j] = a;
          note = `exchange the entries of guardians ${i + 1} and ${j + 1}`;
        } else if (variant === 12) {
          const [x, y] = [listAt(a[0]), listAt(b[0])],
            [p, q] = [x?.[1], y?.[1]];
          if (!x || !y || p === undefined || q === undefined) return null;
          x[1] = q;
          y[1] = p;
          note = `exchange the knowledge proofs of guardians ${i + 1} and ${j + 1}`;
        } else {
          config[0] = W.hex(rng.bytes(32));
          note = "change the epoch under the guardians' proofs";
        }
      }
      if (rebuilt) {
        const polynomials = constants.map((constant, i): Polynomial => ({
          constant: narrow(constant),
          slope: narrow(slopes[i] ?? 0n),
        }));
        config[7] = await guardianRows(
          epoch,
          { guardians: polynomials, transport: world.secrets.transport },
          rng,
          outside,
        );
        world.secrets.guardians = polynomials;
      }
      return reseal(doc, rng, note, valid);
    },
  },
  {
    name: "config-literal",
    level: "rows",
    weight: 5,
    keys: true,
    empty: true,
    async apply(doc, rng) {
      const config = configOf(doc);
      if (!config) return null;
      const field = rng.pick([0, 1, 3, 4, 5, 6, 8]),
        old = textAt(config, field),
        names = [
          "epoch",
          "title",
          "contests",
          "start",
          "stop",
          "eligible count",
          "roll hash",
          "guardians",
          "intake key",
        ];
      if (old === undefined) return null;
      const token = rng.pick([
        isDecimal(old) ? old : "0",
        "1",
        "null",
        "true",
        "false",
        "[]",
        `[${JSON.stringify(old)}]`,
        "1.5",
        "-1",
      ]);
      config[field] = raw(token);
      return reseal(
        doc,
        rng,
        `write the ${names[field] ?? "field"} as the bare token ${token} and pin that text`,
        false,
      );
    },
  },
];
