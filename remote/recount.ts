/* Independent web recount. Can run on a downloaded transcript without a network. */
import type {
  Bytes,
  CipherWire,
  Ciphertext,
  GroupWire,
  ProofWire,
  QuorumSignature,
} from "../ui/web/verifier.ts";
import type { ConfigWire, Election, Envelope, Need, Receipt } from "./protocol.ts";

/** One guardian's partial decryption of one ciphertext, with its equality proof. */
export type FactorWire = [value: GroupWire, proof: ProofWire];
/** A guardian index in decimal and one factor per aggregate ciphertext. */
export type Share = [guardian: string, factors: FactorWire[]];
/** The rows of a public record, in the only order a verifier accepts. */
export type StartRow = [version: "sv-box-1", config: ConfigWire];
export type KeyRow = [kind: "key", voter: string];
export type CastRow = [kind: "cast", envelope: Envelope, receipt: Receipt];
export type CloseRow = [kind: "close", signatures: QuorumSignature[]];
export type TallyRow = [kind: "tally", shares: Share[], totals: string[]];
export type RecordRow = StartRow | KeyRow | CastRow | CloseRow | TallyRow;
/** What a recount says about the receipt it was asked to trace. */
export type ReceiptOutcome =
  | "not-requested"
  | "outside-close"
  | "slot-conflict"
  | "counted"
  | "superseded";
/** Fields every board summary carries, from Lean or from this recount. */
export interface BoardSummary {
  electionPin: string;
  /** The close digest that witnesses sign, in hex. */
  close: string;
  admissions: number;
  turnout: number;
}
export interface ProposedClose extends BoardSummary {
  check: "proposed-close";
}
/** The witnessed homomorphic sum that guardians decrypt. */
export interface Aggregate extends BoardSummary {
  check: "witnessed-aggregate";
  aggregate: CipherWire[];
}
export interface RecountSummary extends BoardSummary {
  check: "verified-recount";
  receipt: ReceiptOutcome;
  totals: number[];
}

/** The `SafeVoteCount` global. */
export interface Recounter {
  /** Replays a whole record, optionally tracing one receipt through it. */
  recount: (
    pin: string,
    lines: AsyncIterable<string> | Iterable<string>,
    ticket?: unknown,
  ) => Promise<RecountSummary>;
  /** Combines two guardian shares and solves each bounded count. */
  tabulate: (
    e: Election,
    aggregate: Pick<Aggregate, "close" | "aggregate" | "turnout">,
    shares: unknown,
  ) => Promise<string[]>;
  /** Splits text chunks into newline-terminated record lines. */
  lines: (chunks: AsyncIterable<string> | Iterable<string>) => AsyncGenerator<string, void, void>;
}

// The first item of an untrusted row, without yet insisting on its length.
const firstOf = (x: unknown): unknown =>
  typeof x === "object" && x !== null && 0 in x ? x[0] : undefined;

const implementation: Recounter = (() => {
  "use strict";
  const {
    P,
    Q,
    G,
    raw,
    hex,
    cipher,
    group,
    member,
    point,
    word,
    pair,
    pow,
    commit,
    signed,
    arr,
    digits,
    quorum,
  } = SafeVoteWeb;
  const B = SafeVoteBox;
  const { number, shareKey, challenge, hash } = B;
  const need: Need = B.need;
  // For exactly three possible pairs, interpolate f(0) from f(i) and f(j).
  function weight(i: number, j: number): bigint {
    return (BigInt(j) * (j > i ? 1n : -1n) * (Math.abs(i - j) === 2 ? (Q + 1n) / 2n : 1n)) % Q;
  }
  async function factors(
    e: Election,
    close: Bytes,
    cts: readonly Ciphertext[],
    share: unknown,
  ): Promise<{ i: number; ds: bigint[] }> {
    const [id, values] = arr(share, 2),
      i = number(id),
      key = shareKey(e, i),
      ds: bigint[] = [];
    need(i >= 1 && i <= 3);
    const factorList = arr(values, cts.length);
    for (const [j, [a, b]] of cts.entries()) {
      const [value, proof] = arr(factorList[j], 2),
        d = group(value),
        [c, v] = pair(proof);
      need(
        member(d) &&
          c < Q &&
          v < Q &&
          c ===
            (await challenge(
              "share",
              close,
              word(i),
              word(j),
              point(key),
              point(a),
              point(b),
              point(d),
              commit(G, a, key, d, c, v),
            )),
        "invalid-share-proof",
      );
      ds.push(d);
    }
    return { i, ds };
  }
  async function combine(
    e: Election,
    close: Bytes,
    cts: readonly Ciphertext[],
    shares: unknown,
  ): Promise<bigint[]> {
    const [first, second] = arr(shares, 2);
    const [x, y] = await Promise.all([
      factors(e, close, cts, first),
      factors(e, close, cts, second),
    ]);
    need(x.i !== y.i, "duplicate-guardian");
    const u = (weight(x.i, y.i) + Q) % Q,
      v = (weight(y.i, x.i) + Q) % Q;
    return cts.map(([, b], k) => {
      const dx = x.ds[k],
        dy = y.ds[k];
      need(dx !== undefined && dy !== undefined);
      return (((b * pow(dx, Q - u)) % P) * pow(dy, Q - v)) % P;
    });
  }
  // Only the public combiner needs a bounded discrete logarithm. Verifiers check g^count.
  async function tabulate(
    e: Election,
    aggregate: Pick<Aggregate, "close" | "aggregate" | "turnout">,
    shares: unknown,
  ): Promise<string[]> {
    const values = await combine(
      e,
      raw(aggregate.close, 32),
      aggregate.aggregate.map(cipher),
      shares,
    );
    const m = Math.ceil(Math.sqrt(aggregate.turnout + 1)),
      table = new Map<bigint, number>();
    let p = 1n;
    for (let i = 0; i < m; i++) {
      table.set(p, i);
      p = (p * G) % P;
    }
    const step = pow(G, Q - BigInt(m));
    return values.map((value) => {
      for (let j = 0; j < m; j++) {
        const low = table.get(value);
        if (low !== undefined && j * m + low <= aggregate.turnout) return String(j * m + low);
        value = (value * step) % P;
      }
      throw Error("count-out-of-range");
    });
  }
  function decode(line: string): unknown {
    need(
      line.length > 0 && line.length <= 1048576 && !/[^a-zA-Z0-9".,_[\]-]/.test(line),
      "invalid-wire",
    );
    let depth = 0;
    for (const c of line) {
      if (c === "[") need(++depth <= 12);
      if (c === "]") need(--depth >= 0);
    }
    let obj: unknown;
    try {
      obj = JSON.parse(line);
    } catch {
      // The parser's own message would quote the record.
      throw Error("invalid-wire");
    }
    need(JSON.stringify(obj) === line && !/"[^"]{618}/.test(line), "noncanonical-record");
    return obj;
  }
  interface Admission {
    revision: number;
    id: string;
    cts: Ciphertext[];
  }
  async function recount(
    pin: string,
    rows: AsyncIterable<string> | Iterable<string>,
    ticket?: unknown,
  ): Promise<RecountSummary> {
    let e: Election | undefined,
      rollHash = await B.empty(),
      previous = "",
      head: Bytes | undefined,
      last = 0,
      count = 0,
      match: string | undefined,
      close: Bytes | undefined,
      totals: number[] | undefined;
    const roll = new Set<string>(),
      effective = new Map<string, Admission>();
    // The requested receipt, once the election has accepted its signature.
    let wanted: unknown[] | undefined;
    for await (const line of rows) {
      const row = decode(line);
      if (!e || !head) {
        const [version, cfg] = arr(row, 2);
        need(version === "sv-box-1");
        e = await B.election(pin, cfg);
        if (ticket) {
          await B.receipt(e, ticket);
          wanted = arr(ticket, 5);
        }
        head = await hash("start", e.bytes);
      } else if (roll.size < e.eligible) {
        const [kind, voter] = arr(row, 2);
        need(
          kind === "key" &&
            typeof voter === "string" &&
            voter > previous &&
            !e.keys.includes(voter),
          "invalid-roll",
        );
        rollHash = await B.addKey(rollHash, voter);
        previous = voter;
        roll.add(voter);
        if (roll.size === e.eligible) need(hex(rollHash) === e.roll, "roll-mismatch");
      } else if (!close && firstOf(row) === "cast") {
        const [, envelope, r] = arr(row, 3);
        const [body, sig] = arr(envelope, 2);
        const [voter, rev] = arr(body, 3),
          tracker = await B.tracker(e, body);
        need(
          typeof voter === "string" &&
            roll.has(voter) &&
            number(rev) === (effective.get(voter)?.revision || 0) + 1 &&
            (await signed(voter, tracker, sig)),
          "invalid-admission",
        );
        const msg = await B.receipt(e, r, hex(tracker));
        const [, slot, time, id] = arr(r, 5);
        need(number(slot) === count && number(time) >= last && count < 0xffffffff, "invalid-order");
        last = number(time);
        if (wanted && slot === wanted[1] && time === wanted[2] && id === wanted[3]) match = voter;
        effective.set(voter, {
          revision: number(rev),
          id: digits(id, 32),
          cts: await B.checkBody(e, body),
        });
        head = await hash("link", head, msg);
        count++;
      } else if (!close) {
        const [kind, sigs] = arr(row, 2);
        need(kind === "close");
        close = await hash("close", e.bytes, word(count), head);
        await quorum(e.witnesses, close, sigs, "invalid-quorum");
      } else {
        const [kind, shares, claimed] = arr(row, 3);
        need(kind === "tally" && !totals, "unexpected-row");
        let cts = Array.from({ length: e.width }, (): Ciphertext => [1n, 1n]);
        for (const v of effective.values())
          cts = cts.map((ct, i) => {
            const cast = v.cts[i];
            need(cast);
            return B.product([ct, cast]);
          });
        const values = await combine(e, close, cts, shares);
        const claims = arr(claimed, e.width).map(number),
          turnout = effective.size;
        totals = claims;
        need(
          claims.every((total, i) => total <= turnout && values[i] === pow(G, BigInt(total))),
          "wrong-total",
        );
        let k = 0;
        for (const c of e.contests) {
          const part = claims.slice(k, (k += c.choices.length));
          need(part.reduce((sum, n) => sum + n, 0) === turnout, "contest-total-mismatch");
        }
      }
    }
    need(totals && close, "incomplete-record");
    const receipt: ReceiptOutcome = !wanted
      ? "not-requested"
      : number(wanted[1]) >= count
        ? "outside-close"
        : !match
          ? "slot-conflict"
          : effective.get(match)?.id === wanted[3]
            ? "counted"
            : "superseded";
    return {
      check: "verified-recount",
      electionPin: pin,
      close: hex(close),
      admissions: count,
      turnout: effective.size,
      receipt,
      totals,
    };
  }
  async function* lines(
    chunks: AsyncIterable<string> | Iterable<string>,
  ): AsyncGenerator<string, void, void> {
    let pending = "";
    for await (const chunk of chunks) {
      const parts = (pending + chunk).split("\n");
      pending = parts.pop() ?? "";
      need(pending.length <= 1048576, "request-limit");
      yield* parts;
    }
    need(pending === "", "truncated-record");
  }
  return { recount, tabulate, lines };
})();

declare global {
  var SafeVoteCount: Recounter;
}
globalThis.SafeVoteCount = implementation;
