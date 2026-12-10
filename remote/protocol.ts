/* Shared browser and Node primitives. Only private status proofs read the wall clock. */
import type { BitWire, Bytes, Ciphertext, GroupWire, ProofWire } from "../ui/web/verifier.ts";

/** One guardian polynomial coefficient with its proof of knowledge. */
export type KnowledgeWire = [value: GroupWire, proof: ProofWire];
/** A guardian's two coefficients and RSA modulus. */
export type GuardianWire = [constant: KnowledgeWire, slope: KnowledgeWire, key: string];
/** A contest name and its choice names, each as hex-encoded printable ASCII. */
export type RaceWire = [name: string, choices: string[]];
/** The ten public values that the box-1 election pin commits to. */
export type ConfigWire = [
  epoch: string,
  title: string,
  races: RaceWire[],
  start: string,
  stop: string,
  eligible: string,
  roll: string,
  guardians: GuardianWire[],
  intake: string,
  witnesses: string[],
];
/** What a verifier is told to trust: the pin and the configuration it must match. */
export type BoxTrust = [pin: string, config: ConfigWire];
export interface Contest {
  name: string;
  /** Decoded choice names followed by the implicit "Leave blank". */
  choices: string[];
}
/** A checked election configuration. Build one only with `election()`. */
export interface Election {
  pin: string;
  bytes: Bytes;
  title: string;
  contests: Contest[];
  /** Total number of encrypted selections across all contests. */
  width: number;
  start: number;
  stop: number;
  eligible: number;
  roll: string;
  key: bigint;
  slope: bigint;
  intake: string;
  witnesses: string[];
  /** Every role key, which no voter key may reuse. */
  keys: string[];
}
/** A passphrase-wrapped voter key file. */
export type CredentialFile = [
  version: "sv-key-1",
  voter: string,
  salt: string,
  iv: string,
  wrapped: string,
];
/** An unlocked voter key. The private key stays non-extractable unless rewrapping. */
export interface Credential {
  voter: string;
  key: CryptoKey;
}
/** A voter key rewrapped under a device key. */
export interface ProtectedCredential {
  wrapped: ArrayBuffer;
  publicPart: ArrayBuffer;
  iv: Bytes;
}
/** A fresh signed request for the voter's own latest admission. */
export type StatusProof = [voter: string, second: string, nonce: string, signature: string];
/** One contest's encrypted selections and the proof that exactly one is set. */
export type ContestBallot = [bits: BitWire[], proof: ProofWire];
export type CastBody = [voter: string, revision: string, contests: ContestBallot[]];
/** A ballot body with the voter's signature over its tracker. */
export type Envelope = [body: CastBody, signature: string];
/** The intake's signed acceptance of one tracker at one slot and time. */
export type Receipt = [pin: string, slot: string, time: string, tracker: string, signature: string];
/** An unsent ballot and the encryption nonces that let the voter challenge it. */
export interface Draft {
  body: CastBody;
  openings: bigint[][];
}
/** Throws `Error(message)` unless `ok` is truthy. */
export type Need = (ok: unknown, message?: string) => asserts ok;

/** The `SafeVoteBox` global: the box-1 voter and record primitives. */
export interface BoxProtocol {
  need: Need;
  utf8: (s: string) => Bytes;
  json: (value: unknown) => Bytes;
  /** Domain-separated SHA-256 under `SafeVote/box-1/`. */
  hash: (tag: string, ...fields: Uint8Array[]) => Promise<Bytes>;
  challenge: (tag: string, ...fields: Uint8Array[]) => Promise<bigint>;
  /** Parses a canonical decimal below 2^32. */
  number: (s: unknown) => number;
  random: (size: number) => Bytes;
  pinFor: (config: unknown) => Promise<string>;
  /** The roll hash before any voter key. */
  empty: () => Promise<Bytes>;
  addKey: (previous: Uint8Array, key: unknown) => Promise<Bytes>;
  response: (c: bigint, w: bigint, secret: bigint) => ProofWire;
  product: (ciphertexts: readonly Ciphertext[]) => Ciphertext;
  /** Checks an untrusted configuration against the pin. */
  election: (pin: string, config: unknown) => Promise<Election>;
  /** Guardian `i`'s public share key. */
  shareKey: (e: Pick<Election, "key" | "slope">, i: number) => bigint;
  register: (password: string) => Promise<CredentialFile>;
  unlock: (file: unknown, password: string) => Promise<Credential>;
  protect: (
    file: unknown,
    password: string,
    aes: CryptoKey,
    params: AesGcmParams,
  ) => Promise<ProtectedCredential>;
  tracker: (e: Election, body: unknown) => Promise<Bytes>;
  statusRequest: (e: Election, credential: Credential, second?: number) => Promise<StatusProof>;
  /** Returns the voter whose fresh signature the proof carries. */
  statusVoter: (e: Election, proof: unknown, now?: number) => Promise<string>;
  prepare: (
    e: Election,
    voter: string,
    revision: number,
    marks: readonly number[],
  ) => Promise<Draft>;
  /** Checks every proof in a ballot body and returns its ciphertexts in contest order. */
  checkBody: (e: Election, body: unknown) => Promise<Ciphertext[]>;
  challengeDraft: (e: Election, draft: Draft, marks: readonly number[]) => Promise<void>;
  authorize: (e: Election, credential: Credential, body: CastBody) => Promise<Envelope>;
  message: (e: Election, slot: number, time: number, id: unknown) => Promise<Bytes>;
  /** Checks an intake receipt and returns the signed message. */
  receipt: (e: Election, ticket: unknown, expected?: string) => Promise<Bytes>;
}

const list = (x: unknown): x is unknown[] => Array.isArray(x);
const utf8 = (s: string) => new TextEncoder().encode(s);
const random = (size: number) => crypto.getRandomValues(new Uint8Array(size));
const unique = (xs: readonly unknown[]) => new Set(xs).size === xs.length;

const implementation: BoxProtocol = (() => {
  "use strict";
  const W = SafeVoteWeb;
  const {
    P,
    Q,
    G,
    num,
    hex,
    raw,
    digits,
    cat,
    point,
    word,
    scalar,
    group,
    pow,
    sha,
    arr,
    count,
    rsaBytes,
    member,
    pair,
    commit,
    signed,
    cipher,
  } = W;
  function need(ok: unknown, message = "invalid-record"): asserts ok {
    if (!ok) throw Error(message);
  }
  const json = (j: unknown) => utf8(JSON.stringify(j));
  const hash = (tag: string, ...fields: Uint8Array[]) =>
    sha(cat(utf8("SafeVote/box-1/" + tag + "\0"), ...fields));
  const challenge = async (tag: string, ...fields: Uint8Array[]) =>
    num(await hash(tag, ...fields)) % Q;
  const number = (s: unknown) => count(s, 0xffffffff);
  const pinFor = async (cfg: unknown) => hex(await hash("config", json(cfg)));
  const empty = () => hash("roll");
  const addKey = (previous: Uint8Array, key: unknown) => hash("key", previous, rsaBytes(key));
  const response = (c: bigint, w: bigint, secret: bigint): ProofWire => [
    scalar(c),
    scalar((w + Q - ((c * secret) % Q)) % Q),
  ];
  const product = (cts: readonly Ciphertext[]) =>
    cts.reduce<Ciphertext>(([a, b], [x, y]) => [(a * x) % P, (b * y) % P], [1n, 1n]);
  function text(h: unknown): string {
    need(typeof h === "string" && h.length <= 616 && h.length % 2 === 0);
    // Bytes that are not UTF-8 decode to a replacement character, which is not printable
    // ASCII, so the check below refuses them as it refuses any other label.
    const s = new TextDecoder("utf-8", { ignoreBOM: true }).decode(raw(h, h.length / 2));
    need(/^[ -~]+$/.test(s) && s.trim() === s, "invalid-label");
    return s;
  }
  function modulusOf(s: unknown): string {
    rsaBytes(s);
    return digits(s, 256);
  }
  const shareKey = (e: Pick<Election, "key" | "slope">, i: number) =>
    (e.key * pow(e.slope, BigInt(i))) % P;
  async function election(pin: string, cfg: unknown): Promise<Election> {
    const [epoch, title, races, start, stop, eligible, roll, guardians, intake, witnesses] = arr(
      cfg,
      10,
    );
    need((await pinFor(cfg)) === pin, "election-pin-mismatch");
    const witnessList = arr(witnesses, 4),
      guardianKeys = arr(guardians, 3).map((g) => arr(g, 3)[2]);
    const intakeKey = modulusOf(intake),
      witnessKeys = witnessList.map(modulusOf);
    const keys = [intakeKey, ...witnessKeys, ...guardianKeys.map(modulusOf)];
    need(unique(keys) && number(start) < number(stop) && number(eligible) > 0);
    const rollHash = digits(roll, 32);
    need(list(races) && races.length >= 1 && races.length <= 16);
    const contests = races.map((race): Contest => {
      const [name, names] = arr(race, 2);
      need(list(names) && names.length >= 2 && names.length <= 31);
      const choices = [...names.map(text), "Leave blank"];
      need(unique(choices));
      return { name: text(name), choices };
    });
    const width = contests.reduce((s, r) => s + r.choices.length, 0);
    need(width <= 128 && unique(contests.map((r) => r.name)));
    const coefficients: Ciphertext = [1n, 1n],
      seen = new Set<bigint>();
    for (const [i, guardian] of arr(guardians, 3).entries()) {
      const parts = arr(guardian, 3);
      for (const j of [0, 1] as const) {
        const [value, proof] = arr(parts[j], 2),
          x = group(value),
          [c, v] = pair(proof);
        need(!seen.has(x) && x !== 1n && member(x) && c < Q && v < Q, "invalid-coefficient");
        seen.add(x);
        const r = (pow(G, v) * pow(x, c)) % P;
        need(
          c ===
            (await challenge(
              "knowledge",
              raw(epoch, 32),
              word(i + 1),
              word(j),
              point(x),
              point(r),
            )),
          "invalid-knowledge-proof",
        );
        coefficients[j] = (coefficients[j] * x) % P;
      }
    }
    const [key, slope] = coefficients;
    const e: Election = {
      pin,
      bytes: raw(pin, 32),
      title: text(title),
      contests,
      width,
      start: number(start),
      stop: number(stop),
      eligible: number(eligible),
      roll: rollHash,
      key,
      slope,
      intake: intakeKey,
      witnesses: witnessKeys,
      keys,
    };
    need(key !== 1n && slope !== 1n && [1, 2, 3].every((i) => shareKey(e, i) !== 1n));
    return e;
  }

  const scheme = { name: "RSA-PSS", hash: "SHA-256" };
  const generate = () =>
    crypto.subtle.generateKey(
      { ...scheme, modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1) },
      true,
      ["sign", "verify"],
    );
  const sign = async (key: CryptoKey, data: BufferSource) =>
    hex(new Uint8Array(await crypto.subtle.sign({ name: "RSA-PSS", saltLength: 32 }, key, data)));
  const modulus = async (key: CryptoKey) => {
    const { n } = await crypto.subtle.exportKey("jwk", key);
    need(n !== undefined);
    return hex(
      Uint8Array.from(atob(n.replaceAll("-", "+").replaceAll("_", "/")), (v) => v.charCodeAt(0)),
    );
  };
  async function wrappingKey(password: unknown, salt: Bytes) {
    need(typeof password === "string" && password.length >= 12, "passphrase-too-short");
    const secret = await crypto.subtle.importKey("raw", utf8(password), "PBKDF2", false, [
      "deriveKey",
    ]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt, hash: "SHA-256", iterations: 600000 },
      secret,
      { name: "AES-GCM", length: 256 },
      false,
      ["wrapKey", "unwrapKey"],
    );
  }
  async function register(password: string): Promise<CredentialFile> {
    // The passphrase is refused here, before a device spends seconds on a key.
    const salt = random(16),
      iv = random(12),
      wrapping = await wrappingKey(password, salt);
    const keys = await generate(),
      voter = await modulus(keys.publicKey);
    const wrapped = await crypto.subtle.wrapKey("pkcs8", keys.privateKey, wrapping, {
      name: "AES-GCM",
      iv,
      additionalData: rsaBytes(voter),
    });
    return ["sv-key-1", voter, hex(salt), hex(iv), hex(new Uint8Array(wrapped))];
  }
  async function openCredential(
    file: unknown,
    password: string,
    forRewrapping: boolean,
  ): Promise<Credential> {
    const [version, voter, salt, iv, blob] = arr(file, 5);
    need(
      version === "sv-key-1" && typeof blob === "string" && blob.length <= 4096,
      "invalid-credential",
    );
    const key = await crypto.subtle.unwrapKey(
      "pkcs8",
      raw(blob, blob.length / 2),
      await wrappingKey(password, raw(salt, 16)),
      { name: "AES-GCM", iv: raw(iv, 12), additionalData: rsaBytes(voter) },
      scheme,
      forRewrapping,
      ["sign"],
    );
    const test = random(32);
    need(await signed(voter, test, await sign(key, test)), "wrong-credential");
    return { voter: digits(voter, 256), key };
  }
  const unlock = (file: unknown, password: string) => openCredential(file, password, false);
  // Only transiently allow WebCrypto to rewrap the backup. The raw RSA
  // private key and the original passphrase never go into browser storage.
  async function protect(file: unknown, password: string, aes: CryptoKey, params: AesGcmParams) {
    const { voter, key } = await openCredential(file, password, true);
    const iv = random(12);
    const wrapped = await crypto.subtle.wrapKey("pkcs8", key, aes, params);
    const publicPart = await crypto.subtle.encrypt({ ...params, iv }, aes, rsaBytes(voter));
    return { wrapped, publicPart, iv };
  }

  const statusHash = (e: Election, voter: unknown, second: number, nonce: unknown) =>
    hash("status", e.bytes, rsaBytes(voter), word(second), raw(nonce, 32));
  async function statusRequest(
    e: Election,
    { voter, key }: Credential,
    second = Math.floor(Date.now() / 1000),
  ): Promise<StatusProof> {
    const nonce = hex(random(32));
    return [
      voter,
      String(second),
      nonce,
      await sign(key, await statusHash(e, voter, second, nonce)),
    ];
  }
  async function statusVoter(e: Election, proof: unknown, now = Math.floor(Date.now() / 1000)) {
    const [voter, t, nonce, signature] = arr(proof, 4);
    const second = number(t);
    need(Math.abs(now - second) <= 90, "status-expired");
    need(
      await signed(voter, await statusHash(e, voter, second, nonce), signature),
      "invalid-status-proof",
    );
    return digits(voter, 256);
  }
  const tracker = (e: Election, body: unknown) => hash("cast", e.bytes, json(body));
  const scope = (e: Election, voter: unknown, revision: number, i: number) =>
    cat(e.bytes, rsaBytes(voter), word(revision), word(i));
  const select = (ctx: Bytes, j: number) => hash("selection", ctx, word(j));
  async function prepare(
    e: Election,
    voter: string,
    revision: number,
    marks: readonly number[],
  ): Promise<Draft> {
    need(Number.isInteger(revision) && revision > 0 && revision < 2 ** 32);
    arr(marks, e.contests.length);
    const coin = W.ballotCoins();
    const races: ContestBallot[] = [],
      openings: bigint[][] = [];
    for (const [i, race] of e.contests.entries()) {
      const ctx = scope(e, voter, revision, i),
        mark = marks[i],
        bits: BitWire[] = [],
        nonces: bigint[] = [];
      need(
        mark !== undefined && Number.isInteger(mark) && mark >= 0 && mark < race.choices.length,
        "missing-choice",
      );
      for (const j of race.choices.keys()) {
        const r = coin();
        nonces.push(r);
        bits.push(
          await W.prepare(e.key, await select(ctx, j), [
            mark === j ? "yes" : "no",
            scalar(r),
            scalar(coin()),
            [scalar(coin()), scalar(coin())],
          ]),
        );
      }
      const w = coin();
      const c = await challenge(
        "one",
        ctx,
        await hash("vector", json(bits)),
        point(pow(G, w)),
        point(pow(e.key, w)),
      );
      races.push([bits, response(c, w, nonces.reduce((a, b) => a + b, 0n) % Q)]);
      openings.push(nonces);
    }
    return { body: [voter, String(revision), races], openings };
  }
  async function checkBody(e: Election, body: unknown): Promise<Ciphertext[]> {
    const [voter, rev, races] = arr(body, 3),
      revision = number(rev),
      cts: Ciphertext[] = [];
    need(revision > 0);
    const ballots = arr(races, e.contests.length);
    for (const [i, contest] of e.contests.entries()) {
      const [bits, proof] = arr(ballots[i], 2),
        ctx = scope(e, voter, revision, i),
        [c, v] = pair(proof);
      need(c < Q && v < Q, "invalid-contest-proof");
      const selections = arr(bits, contest.choices.length);
      for (const [j, bit] of selections.entries())
        need(await W.bitOK(await select(ctx, j), e.key, bit), "invalid-selection-proof");
      const values = selections.map((bit) => cipher(arr(bit, 3)[0])),
        [a, b] = product(values);
      need(
        c ===
          (await challenge(
            "one",
            ctx,
            await hash("vector", json(bits)),
            commit(G, e.key, a, (b * pow(G, Q - 1n)) % P, c, v),
          )),
        "invalid-contest-proof",
      );
      cts.push(...values);
    }
    return cts;
  }
  async function challengeDraft(
    e: Election,
    draft: Draft,
    marks: readonly number[],
  ): Promise<void> {
    const cts = await checkBody(e, draft.body);
    let k = 0;
    for (const [i, race] of e.contests.entries()) {
      for (const j of race.choices.keys()) {
        const r = draft.openings[i]?.[j],
          ct = cts[k++];
        need(
          r !== undefined &&
            ct &&
            r > 0n &&
            r < Q &&
            ct[0] === pow(G, r) &&
            ct[1] === (pow(e.key, r) * (marks[i] === j ? G : 1n)) % P,
          "opening-mismatch",
        );
      }
    }
  }
  async function authorize(e: Election, credential: Credential, body: CastBody): Promise<Envelope> {
    // Sign and return one snapshot, even if the caller edits its input while
    // WebCrypto computes the tracker or awaits a signature.
    const snapshot = structuredClone(body);
    need(credential.voter === snapshot[0]);
    return [snapshot, await sign(credential.key, await tracker(e, snapshot))];
  }
  const message = (e: Election, slot: number, time: number, id: unknown) =>
    hash("accepted", e.bytes, word(slot), word(time), raw(id, 32));
  async function receipt(e: Election, ticket: unknown, expected?: string): Promise<Bytes> {
    const [pin, slot, t, id, sig] = arr(ticket, 5),
      pos = number(slot),
      time = number(t);
    need(
      pin === e.pin &&
        (expected === undefined || expected === id) &&
        time >= e.start &&
        time < e.stop,
      "wrong-receipt",
    );
    const msg = await message(e, pos, time, id);
    need(await signed(e.intake, msg, sig), "invalid-receipt");
    return msg;
  }
  return {
    need,
    utf8,
    json,
    hash,
    challenge,
    number,
    random,
    pinFor,
    empty,
    addKey,
    response,
    product,
    election,
    shareKey,
    register,
    unlock,
    protect,
    tracker,
    statusRequest,
    statusVoter,
    prepare,
    checkBody,
    challengeDraft,
    authorize,
    message,
    receipt,
  };
})();

declare global {
  var SafeVoteBox: BoxProtocol;
}
globalThis.SafeVoteBox = implementation;
