/* Independent offline implementation of the remote-1 wire contract. */

/** Bytes backed by a plain ArrayBuffer, as WebCrypto requires. */
export type Bytes = Uint8Array<ArrayBuffer>;
/** A 4096-bit group element as two 256-byte lowercase hex halves. */
export type GroupWire = [high: string, low: string];
/** An ElGamal ciphertext on the wire. */
export type CipherWire = [a: GroupWire, b: GroupWire];
/** A Schnorr-style challenge and response, each a 32-byte hex scalar. */
export type ProofWire = [challenge: string, response: string];
/** One encrypted bit with its zero-or-one disjunctive proof. */
export type BitWire = [ciphertext: CipherWire, zero: ProofWire, one: ProofWire];
/** A decoded ElGamal ciphertext. */
export type Ciphertext = [a: bigint, b: bigint];
/** A decoded pair of scalars. */
export type ScalarPair = [bigint, bigint];
/** A witness index in decimal and that witness's RSA-PSS signature in hex. */
export type QuorumSignature = [index: string, signature: string];

export type Choice = "yes" | "no";
export type Phase = "snapshot" | "close";
export type ReceiptStatus =
  | "in-close"
  | "in-snapshot"
  | "awaiting-publication"
  | "outside-close"
  | "slot-conflict";
/** A witnessed checkpoint: phase, decimal size, Merkle root and signatures. */
export type CheckpointWire = [
  phase: Phase,
  size: string,
  root: string,
  signatures: QuorumSignature[],
];
/** The seven public values that the remote-1 election pin commits to. */
export type RemoteConfigWire = [
  epoch: string,
  manifest: string,
  roll: string,
  key: GroupWire,
  issuer: string,
  intake: string,
  witnesses: string[],
];
export type RemoteTrust = [pin: string, config: RemoteConfigWire];
/** Fields returned by each remote-1 check, before `check` and `electionPin` are added. */
export interface RemoteResults {
  "remote-prepare": { ballot: BitWire };
  "remote-challenge": { status: "challenge-matches" };
  "remote-receipt": { status: ReceiptStatus; position: number; checkpoint: string };
  "remote-private-audit": { resultMessage: string };
  "remote-result": { checkpoint: string; turnout: number; yes: number; no: number };
  "remote-prefix": { from: string; to: string };
}
export type RemoteOperation = keyof RemoteResults;
export type RemoteChecked<Op extends RemoteOperation = RemoteOperation> = {
  [K in Op]: { check: K; electionPin: string } & RemoteResults[K];
}[Op];
export type RemoteVerdict =
  | { version: 1; ok: true; result: RemoteChecked }
  | { version: 1; ok: false; error: string };

/** The `SafeVoteWeb` global: remote-1 checks and the primitives the box-1 code shares. */
export interface WebVerifier {
  /** Runs one `["safevote-1", op, trust, body]` request. Never throws. */
  evaluate: (request: unknown) => Promise<RemoteVerdict>;
  /** Returns `x` if it is an array of exactly `n` items, else throws `invalid-wire`. */
  arr: (x: unknown, n: number) => unknown[];
  /** Parses a canonical decimal no greater than `max`. */
  count: (s: unknown, max: number) => number;
  /** Decodes a 2048-bit RSA modulus in hex. */
  rsaBytes: (s: unknown) => Bytes;
  /** Checks an RSA-PSS SHA-256 signature under a hex modulus. */
  signed: (modulus: unknown, message: BufferSource, signature: unknown) => Promise<boolean>;
  /** Whether `n` lies in the order-Q subgroup. */
  member: (n: bigint) => boolean;
  pair: (v: unknown) => ScalarPair;
  commit: (l: bigint, r: bigint, x: bigint, y: bigint, c: bigint, v: bigint) => Bytes;
  prepare: (key: bigint, pin: Bytes, body: unknown) => Promise<BitWire>;
  bitOK: (pin: Bytes, key: bigint, ballot: unknown) => Promise<boolean>;
  /** Requires three distinct valid witness signatures, else throws `error`. */
  quorum: (
    witnesses: readonly unknown[],
    message: BufferSource,
    signatures: unknown,
    error: string,
  ) => Promise<void>;
  configPin: (config: unknown) => Promise<Bytes>;
  tree: (entries: readonly Uint8Array[]) => Promise<Bytes>;
  tag: (label: string, ...args: Uint8Array[]) => Promise<Bytes>;
  sha: (bytes: BufferSource) => Promise<Bytes>;
  cat: (...parts: Uint8Array[]) => Bytes;
  word: (n: number) => Bytes;
  /** Decodes exactly `n` bytes of lowercase hex, else throws `invalid-hex`. */
  raw: (s: unknown, n: number) => Bytes;
  /** Returns `s` if it is exactly `n` bytes of lowercase hex, else throws `invalid-hex`. */
  digits: (s: unknown, n: number) => string;
  hex: (bytes: ArrayLike<number>) => string;
  point: (n: bigint) => Bytes;
  scalar: (n: bigint) => string;
  chunks: (n: bigint) => GroupWire;
  group: (v: unknown) => bigint;
  num: (bytes: ArrayLike<number>) => bigint;
  /** A uniformly random nonzero scalar below Q. */
  coin: () => bigint;
  /** One short-lived source per ballot. Repeated values fail closed. */
  ballotCoins: () => () => bigint;
  ballotBytes: (ballot: unknown) => Bytes;
  cipher: (v: unknown) => Ciphertext;
  pow: (a: bigint, n: bigint) => bigint;
  P: bigint;
  Q: bigint;
  G: bigint;
}

const list = (x: unknown): x is unknown[] => Array.isArray(x);
// The first item of an untrusted value, without yet insisting on its length.
const head = (x: unknown): unknown =>
  typeof x === "object" && x !== null && 0 in x ? x[0] : undefined;
const hex = (bytes: ArrayLike<number>) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const sha = async (b: BufferSource) => new Uint8Array(await crypto.subtle.digest("SHA-256", b));
const same = <T>(xs: readonly T[], op: (x: T) => unknown) => new Set(xs.map(op)).size === xs.length;

const implementation: WebVerifier = (() => {
  "use strict";
  const { p, q, g } = SafeVoteExample;
  const P = BigInt("0x" + p),
    Q = BigInt("0x" + q),
    G = BigInt("0x" + g);
  const enc = new TextEncoder();
  interface Trust {
    pin: Bytes;
    roll: Bytes;
    key: bigint;
    issuer: unknown;
    intake: unknown;
    witnesses: unknown[];
  }
  interface Checkpoint {
    phase: Phase;
    size: number;
    root: Bytes;
    digest: Bytes;
  }
  function fail(code: string): never {
    throw new Error(code);
  }
  function need(ok: unknown, code = "invalid-wire"): asserts ok {
    if (!ok) fail(code);
  }
  function arr(x: unknown, n: number): unknown[] {
    need(list(x) && x.length === n);
    return x;
  }
  function many(x: unknown, max: number): unknown[] {
    need(list(x) && x.length <= max, "collection-limit");
    return x;
  }
  function digits(s: unknown, n: number): string {
    need(typeof s === "string" && s.length === n * 2 && !/[^0-9a-f]/.test(s), "invalid-hex");
    return s;
  }
  function raw(s: unknown, n: number): Bytes {
    const pairs = digits(s, n).match(/../g);
    need(pairs, "invalid-hex");
    return Uint8Array.from(pairs, (b) => parseInt(b, 16));
  }
  const num = (bytes: ArrayLike<number>) => BigInt("0x" + hex(bytes));
  const fixed = (n: bigint | number, width: number) =>
    raw(n.toString(16).padStart(2 * width, "0"), width);
  const word = (n: number) => fixed(n, 4);
  const point = (n: bigint) => fixed(n, 512);
  const scalar = (n: bigint) => hex(fixed(n, 32));
  const scalarValue = (s: unknown) => num(raw(s, 32));
  const chunks = (n: bigint): GroupWire => [hex(point(n).slice(0, 256)), hex(point(n).slice(256))];
  function group(v: unknown): bigint {
    const [high, low] = arr(v, 2);
    return num(cat(raw(high, 256), raw(low, 256)));
  }
  function count(s: unknown, max: number): number {
    need(
      typeof s === "string" &&
        s.length > 0 &&
        s.length <= 10 &&
        !/[^0-9]/.test(s) &&
        (s.length === 1 || s[0] !== "0"),
      "invalid-decimal",
    );
    const n = Number(s);
    need(n <= max, "range-limit");
    return n;
  }
  function cat(...parts: Uint8Array[]): Bytes {
    const out = new Uint8Array(parts.reduce((sum, b) => sum + b.length, 0));
    let i = 0;
    for (const b of parts) {
      out.set(b, i);
      i += b.length;
    }
    return out;
  }
  const tag = (label: string, ...args: Uint8Array[]) =>
    sha(cat(enc.encode("SafeVote/remote-1/" + label + "\0"), ...args));
  function pow(a: bigint, n: bigint): bigint {
    let r = 1n;
    while (n > 0n) {
      if (n & 1n) r = (r * a) % P;
      a = (a * a) % P;
      n >>= 1n;
    }
    return r;
  }
  const member = (n: bigint) => n > 0n && n < P && pow(n, Q) === 1n;
  function cipher(v: unknown): Ciphertext {
    const [a, b] = arr(v, 2);
    return [group(a), group(b)];
  }
  function pair(v: unknown): ScalarPair {
    const [c, r] = arr(v, 2);
    return [scalarValue(c), scalarValue(r)];
  }
  function response(v: unknown, error: string): ScalarPair {
    const s = pair(v);
    need(
      s.every((n) => n < Q),
      error,
    );
    return s;
  }
  const validCT = (a: bigint, b: bigint) => a !== 1n && member(a) && member(b);
  const commit = (l: bigint, r: bigint, x: bigint, y: bigint, c: bigint, v: bigint) =>
    cat(point((pow(l, v) * pow(x, c)) % P), point((pow(r, v) * pow(y, c)) % P));
  function coin(): bigint {
    const bytes = new Uint8Array(32);
    try {
      // Rejection sampling preserves uniformity. Bound the loop so a broken
      // platform returning only zeros cannot hang the page.
      for (let attempt = 0; attempt < 8; attempt++) {
        crypto.getRandomValues(bytes);
        const n = num(bytes);
        if (n > 0n && n < Q) return n;
      }
    } catch {
      // Never forward platform exception text with a secret-bearing request.
      throw Error("invalid-randomness");
    } finally {
      bytes.fill(0);
    }
    throw Error("invalid-randomness");
  }
  function ballotCoins(): () => bigint {
    // Catch a stuck or cycling source even when it emits in-range scalars.
    // No election-wide state. This cannot establish unpredictability.
    const seen = new Set<bigint>();
    return () => {
      const n = coin();
      need(!seen.has(n), "invalid-randomness");
      seen.add(n);
      return n;
    };
  }
  const eq = (a: Uint8Array, b: Uint8Array) => hex(a) === hex(b);
  function choice(s: unknown): boolean {
    need(s === "yes" || s === "no", "invalid-choice");
    return s === "yes";
  }
  function rsaBytes(s: unknown): Bytes {
    const b = raw(s, 256);
    need((b[0] ?? 0) >= 128 && (b[255] ?? 0) & 1, "invalid-election-keys");
    return b;
  }
  async function signed(modulus: unknown, message: BufferSource, signature: unknown) {
    const b = rsaBytes(modulus),
      sig = raw(signature, 256);
    const n = btoa(String.fromCharCode(...b))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "RSA", n, e: "AQAB" },
      { name: "RSA-PSS", hash: "SHA-256" },
      false,
      ["verify"],
    );
    return crypto.subtle.verify({ name: "RSA-PSS", saltLength: 32 }, key, sig, message);
  }
  async function settings(c: unknown): Promise<Trust> {
    const [epoch, m, roll, k, issuer, intake, ws] = arr(c, 7);
    const witnesses = arr(ws, 4);
    const keys = [issuer, intake, ...witnesses].map(rsaBytes);
    const key = group(k);
    need(same(keys, hex) && key !== 1n && member(key), "invalid-election-keys");
    const epochBytes = raw(epoch, 32),
      manifest = raw(m, 32),
      rollBytes = raw(roll, 32);
    const pin = await tag("config", epochBytes, manifest, rollBytes, point(key), ...keys);
    return { pin, roll: rollBytes, key, issuer, intake, witnesses };
  }
  const configPin = async (c: unknown) => (await settings(c)).pin;
  async function quorum(
    ws: readonly unknown[],
    message: BufferSource,
    sigs: unknown,
    error: string,
  ): Promise<void> {
    const signatures = many(sigs, 4);
    need(signatures.length >= 3, error);
    const seen = new Set<number>();
    for (const sig of signatures) {
      const [index, s] = arr(sig, 2);
      const i = count(index, 0xffffffff);
      need(i < ws.length && !seen.has(i) && (await signed(ws[i], message, s)), error);
      seen.add(i);
    }
  }
  async function tree(entries: readonly Uint8Array[]): Promise<Bytes> {
    let layer = await Promise.all(entries.map((v) => sha(cat(Uint8Array.of(0), v))));
    for (;;) {
      const [root] = layer;
      if (!root) return sha(new Uint8Array());
      if (layer.length === 1) return root;
      const row: Bytes[] = [];
      for (const [i, left] of layer.entries()) {
        if (i % 2) continue;
        const right = layer[i + 1];
        row.push(right ? await sha(cat(Uint8Array.of(1), left, right)) : left);
      }
      layer = row;
    }
  }
  async function checkpoint(t: Trust, cp: unknown): Promise<Checkpoint> {
    const [phase, ns, r, sigs] = arr(cp, 4),
      size = count(ns, 256),
      root = raw(r, 32);
    need(phase === "snapshot" || phase === "close", "invalid-phase");
    need(size || eq(root, await tree([])), "invalid-checkpoint");
    const digest = await tag(phase, t.pin, word(size), root);
    await quorum(t.witnesses, digest, sigs, "checkpoint-quorum");
    return { phase, size, root, digest };
  }
  async function admission(t: Trust, body: unknown): Promise<RemoteResults["remote-receipt"]> {
    const [receipt, header, evidence] = arr(body, 3),
      cp = await checkpoint(t, header);
    const [pos, commitment, sig] = arr(receipt, 3),
      i = count(pos, 255),
      entry = raw(commitment, 32);
    need(
      await signed(t.intake, await tag("receipt", t.pin, word(i), entry), sig),
      "invalid-intake-receipt",
    );
    let status: ReceiptStatus;
    if (i >= cp.size) {
      arr(evidence, 0);
      status = cp.phase === "close" ? "outside-close" : "awaiting-publication";
    } else {
      need(list(evidence) && evidence.length, "inclusion-proof-needed");
      const [posted, steps] = arr(evidence, 2),
        actual = raw(posted, 32);
      const path = many(steps, 8);
      let index = i,
        width = cp.size,
        consumed = 0,
        hash = await sha(cat(Uint8Array.of(0), actual));
      while (width > 1) {
        if (index % 2 || index + 1 < width) {
          need(consumed < path.length, "invalid-inclusion-proof");
          const sibling = raw(path[consumed++], 32);
          hash = await sha(
            cat(Uint8Array.of(1), ...(index % 2 ? [sibling, hash] : [hash, sibling])),
          );
        }
        index = Math.floor(index / 2);
        width = Math.ceil(width / 2);
      }
      need(consumed === path.length && eq(hash, cp.root), "invalid-inclusion-proof");
      status = !eq(entry, actual)
        ? "slot-conflict"
        : cp.phase === "close"
          ? "in-close"
          : "in-snapshot";
    }
    return { status, position: i, checkpoint: hex(cp.digest) };
  }
  async function prepare(key: bigint, pin: Bytes, body: unknown): Promise<BitWire> {
    const [option, n, w, simulation] = arr(body, 4),
      yes = choice(option),
      r = scalarValue(n),
      u = scalarValue(w);
    const [c, v] = response(simulation, "invalid-randomness");
    need(r > 0n && r < Q && u > 0n && u < Q, "invalid-randomness");
    const a = pow(G, r),
      b = (pow(key, r) * (yes ? G : 1n)) % P;
    const actual = cat(point(pow(G, u)), point(pow(key, u)));
    const fake = commit(G, key, a, yes ? b : (b * pow(G, Q - 1n)) % P, c, v);
    const h =
      num(
        await tag(
          "bit",
          pin,
          point(key),
          point(a),
          point(b),
          ...(yes ? [fake, actual] : [actual, fake]),
        ),
      ) % Q;
    const realC = (h + Q - c) % Q,
      real: ProofWire = [scalar(realC), scalar((u + Q - ((realC * r) % Q)) % Q)];
    const simulated: ProofWire = [scalar(c), scalar(v)];
    return yes
      ? [[chunks(a), chunks(b)], simulated, real]
      : [[chunks(a), chunks(b)], real, simulated];
  }
  function ballotBytes(b: unknown): Bytes {
    const [ct, z, o] = arr(b, 3);
    return cat(
      ...cipher(ct).map(point),
      ...pair(z).map((x) => fixed(x, 32)),
      ...pair(o).map((x) => fixed(x, 32)),
    );
  }
  async function bitOK(pin: Bytes, key: bigint, ballot: unknown): Promise<boolean> {
    const [ct, z, o] = arr(ballot, 3),
      [a, b] = cipher(ct),
      [c0, v0] = pair(z),
      [c1, v1] = pair(o);
    if ([c0, v0, c1, v1].some((n) => n >= Q) || !validCT(a, b)) return false;
    const h = await tag(
      "bit",
      pin,
      point(key),
      point(a),
      point(b),
      commit(G, key, a, b, c0, v0),
      commit(G, key, a, (b * pow(G, Q - 1n)) % P, c1, v1),
    );
    return (c0 + c1) % Q === num(h) % Q;
  }
  async function readResult(t: Trust, cpWire: unknown, data: unknown) {
    const cp = await checkpoint(t, cpWire);
    need(cp.phase === "close", "close-required");
    const [n, ct, y, proof] = arr(data, 4),
      turnout = count(n, 256),
      yes = count(y, 256);
    need(yes <= turnout && turnout <= cp.size, "invalid-turnout");
    const [a, b] = cipher(ct),
      [challenge, v] = response(proof, "invalid-tally-decryption");
    const stmt = await tag("aggregate", cp.digest, word(turnout), point(a), point(b));
    const commitment = commit(G, a, t.key, (b * pow(G, (Q - BigInt(yes)) % Q)) % P, challenge, v);
    need(
      validCT(a, b) && num(await tag("decrypt", stmt, word(yes), commitment)) % Q === challenge,
      "invalid-tally-decryption",
    );
    const message = await tag("result", stmt, word(yes), fixed(challenge, 32), fixed(v, 32));
    return { cp, turnout, yes, message, a, b };
  }
  async function audit(t: Trust, body: unknown): Promise<RemoteResults["remote-private-audit"]> {
    const [cp, data, roll, admitted, blind] = arr(body, 5),
      r = await readResult(t, cp, data);
    const handles = many(roll, 256).map((h) => raw(h, 32)),
      pad = scalarValue(blind);
    need(
      same(handles, hex) && eq(await tag("roll", word(handles.length), ...handles), t.roll),
      "roll-mismatch",
    );
    const rows = many(admitted, 256);
    need(rows.length === r.cp.size, "admissions-mismatch");
    const registry = new Set(handles.map(hex)),
      ranks = new Set<string>(),
      salts = new Set<string>(),
      ciphertexts = new Set<string>();
    const entries: Bytes[] = [],
      winners = new Map<string, { rank: number; ct: Ciphertext }>();
    for (const [i, row] of rows.entries()) {
      const [h, n, salt, b, auth, receipt] = arr(row, 6),
        handle = hex(raw(h, 32)),
        rank = count(n, 0xffffffff);
      const bytes = ballotBytes(b),
        saltBytes = raw(salt, 32);
      const entry = await tag("submission", t.pin, saltBytes, raw(h, 32), word(rank), bytes);
      entries.push(entry);
      need(rank > 0 && registry.has(handle), "ineligible-authorization");
      const id = handle + "/" + rank,
        ctID = hex(bytes.slice(0, 1024));
      need(!ranks.has(id), "duplicate-authorization");
      ranks.add(id);
      need(!salts.has(hex(saltBytes)), "reused-salt");
      salts.add(hex(saltBytes));
      need(!ciphertexts.has(ctID), "replayed-ciphertext");
      ciphertexts.add(ctID);
      need(
        await signed(t.issuer, await tag("authorize", t.pin, entry), auth),
        "invalid-authorization",
      );
      need(
        await signed(t.intake, await tag("receipt", t.pin, word(i), entry), receipt),
        "invalid-intake-receipt",
      );
      need(await bitOK(t.pin, t.key, b), "invalid-binary-proof");
      const prior = winners.get(handle);
      if (!prior || prior.rank < rank) winners.set(handle, { rank, ct: cipher(head(b)) });
    }
    need(eq(await tree(entries), r.cp.root), "admissions-mismatch");
    let a = pow(G, pad),
      b = pow(t.key, pad);
    for (const win of winners.values()) {
      a = (a * win.ct[0]) % P;
      b = (b * win.ct[1]) % P;
    }
    need(
      pad > 0n && pad < Q && winners.size === r.turnout && a === r.a && b === r.b,
      "effective-aggregate-mismatch",
    );
    return { resultMessage: hex(r.message) };
  }
  async function run(op: unknown, t: Trust, body: unknown): Promise<RemoteChecked> {
    const electionPin = hex(t.pin);
    switch (op) {
      case "remote-receipt":
        return { check: op, electionPin, ...(await admission(t, body)) };
      case "remote-private-audit":
        return { check: op, electionPin, ...(await audit(t, body)) };
      case "remote-result": {
        const [cp, data, sigs] = arr(body, 3),
          r = await readResult(t, cp, data);
        await quorum(t.witnesses, r.message, sigs, "result-quorum");
        return {
          check: op,
          electionPin,
          checkpoint: hex(r.cp.digest),
          turnout: r.turnout,
          yes: r.yes,
          no: r.turnout - r.yes,
        };
      }
      case "remote-prefix": {
        const [old, newer, xs] = arr(body, 3),
          a = await checkpoint(t, old),
          b = await checkpoint(t, newer);
        const records = many(xs, 256).map((h) => raw(h, 32));
        need(
          a.size <= b.size &&
            b.size === records.length &&
            (a.phase !== "close" || (b.phase === "close" && a.size === b.size)) &&
            eq(await tree(records.slice(0, a.size)), a.root) &&
            eq(await tree(records), b.root),
          "inconsistent-history",
        );
        return { check: op, electionPin, from: hex(a.digest), to: hex(b.digest) };
      }
      case "remote-prepare":
        return { check: op, electionPin, ballot: await prepare(t.key, t.pin, body) };
      case "remote-challenge": {
        const [ballot, v, n] = arr(body, 3),
          yes = choice(v),
          nonce = scalarValue(n),
          [a, b] = cipher(head(ballot));
        need(
          nonce > 0n &&
            nonce < Q &&
            pow(G, nonce) === a &&
            (pow(t.key, nonce) * (yes ? G : 1n)) % P === b &&
            (await bitOK(t.pin, t.key, ballot)),
          "opening-mismatch",
        );
        return { check: op, electionPin, status: "challenge-matches" };
      }
      default:
        return fail("unknown-operation");
    }
  }
  async function evaluate(req: unknown): Promise<RemoteVerdict> {
    try {
      const [version, op, trust, body] = arr(req, 4);
      need(version === "safevote-1", "unknown-version");
      const [expected, c] = arr(trust, 2),
        t = await settings(c);
      need(eq(t.pin, raw(expected, 32)), "election-pin-mismatch");
      return { version: 1, ok: true, result: await run(op, t, body) };
    } catch (e) {
      return { version: 1, ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }
  return {
    evaluate,
    arr,
    count,
    rsaBytes,
    signed,
    member,
    pair,
    commit,
    prepare,
    bitOK,
    quorum,
    configPin,
    tree,
    tag,
    sha,
    cat,
    word,
    raw,
    digits,
    hex,
    point,
    scalar,
    chunks,
    group,
    num,
    coin,
    ballotCoins,
    ballotBytes,
    cipher,
    pow,
    P,
    Q,
    G,
  };
})();

declare global {
  var SafeVoteWeb: WebVerifier;
}
globalThis.SafeVoteWeb = implementation;
