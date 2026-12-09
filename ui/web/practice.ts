/* Disposable, on-device election authorities for the practice flow. */
import type {
  BitWire,
  Bytes,
  CheckpointWire,
  Choice,
  CipherWire,
  GroupWire,
  Phase,
  ProofWire,
  QuorumSignature,
  ReceiptStatus,
  RemoteChecked,
  RemoteOperation,
} from "./verifier.ts";

export type { Choice, ReceiptStatus };
type Operation = RemoteOperation;
export type DeskRequest<Op extends Operation = Operation, Body = unknown> = [
  "safevote-1",
  Op,
  [string, unknown],
  Body,
];
export type Checked<Op extends Operation> = RemoteChecked<Op>;
/** A signed checkpoint together with the digest its witnesses signed. */
export interface Checkpoint {
  digest: Bytes;
  wire: CheckpointWire;
}
export type History = DeskRequest<"remote-prefix", [CheckpointWire, CheckpointWire, string[]]>;
export type Receipt = DeskRequest<"remote-receipt", [unknown, unknown, unknown]>;
/** One practice authority: its public modulus and a signing function over its hidden key. */
export interface Signer {
  modulus: string;
  sign: (message: Bytes) => Promise<string>;
}
/** One admitted practice ballot as the private audit reads it. */
export type AdmissionRow = [
  handle: string,
  serial: string,
  salt: string,
  ballot: BitWire,
  authorization: string,
  receipt: string,
];
/** The intake's signed slot for one entry. */
export type SlotWire = [position: string, entry: string, signature: string];
/** Turnout, aggregate ciphertext, yes count and decryption proof. */
export type ResultWire = [turnout: string, aggregate: CipherWire, yes: string, proof: ProofWire];
export type NativeKind = "swift" | "kotlin" | "web";

/** A disposable election whose every authority lives in this page. */
export interface PracticeSession {
  readonly trust: [string, unknown[]];
  readonly entries: Bytes[];
  readonly receipts: SlotWire[];
  readonly sealed: boolean;
  readonly prepared?: { option: Choice; nonce: string; ballot: BitWire } | null;
  readonly lastIssued?: Receipt | null;
  readonly resultRequest?: DeskRequest<"remote-result">;
  readonly closed?: { cp: Checkpoint; request: DeskRequest<"remote-result"> };
  request: <Op extends Operation, Body>(op: Op, body: Body) => DeskRequest<Op, Body>;
  prepare: (option: Choice) => Promise<void>;
  discard: () => void;
  challenge: () => Promise<Checked<"remote-challenge">>;
  checkpoint: (phase: Phase, entries: Bytes[]) => Promise<Checkpoint>;
  cast: () => Promise<Receipt>;
  currentReceipt: () => Promise<Receipt>;
  closingHistory: () => History;
  close: () => Promise<DeskRequest<"remote-result">>;
}
/** The `SafeVoteDesk` global. */
export interface PracticeDesk {
  Practice: { create: () => Promise<PracticeSession> };
  /** Runs one request in the native Lean verifier when hosted, else in this page. */
  evaluate: <Op extends Operation>(request: DeskRequest<Op>) => Promise<Checked<Op>>;
  nativeKind: () => NativeKind;
  saveEvidence: (request: DeskRequest<"remote-prefix" | "remote-receipt">) => Promise<void>;
  /** Rechecks a saved receipt against a later closing history. */
  updateReceipt: (
    receipt: DeskRequest<"remote-receipt">,
    history: unknown,
  ) => Promise<{ req: Receipt; verified: Checked<"remote-receipt"> }>;
}

type Fields = Record<string, unknown>;
type ResultGuards = { [Op in Operation]: (r: Fields) => r is Fields & RemoteChecked<Op> };
const list = (x: unknown): x is unknown[] => Array.isArray(x);
const isFields = (x: unknown): x is Fields => typeof x === "object" && x !== null && !list(x);
const isText = (x: unknown): x is string => typeof x === "string";
const isCount = (x: unknown): x is number => Number.isSafeInteger(x);
const isPair = (x: unknown): x is GroupWire & ProofWire =>
  list(x) && x.length === 2 && x.every(isText);
const isBit = (x: unknown): x is BitWire =>
  list(x) &&
  x.length === 3 &&
  list(x[0]) &&
  x[0].length === 2 &&
  x[0].every(isPair) &&
  isPair(x[1]) &&
  isPair(x[2]);
const statuses: readonly unknown[] = [
  "in-close",
  "in-snapshot",
  "awaiting-publication",
  "outside-close",
  "slot-conflict",
] satisfies ReceiptStatus[];
// A native host answers in JSON, so each result is checked before it is trusted as typed.
const isCheck = <Op extends Operation>(
  r: Fields,
  op: Op,
): r is Fields & { check: Op; electionPin: string } =>
  r["check"] === op && isText(r["electionPin"]);
const results: ResultGuards = {
  "remote-prepare": (r): r is Fields & RemoteChecked<"remote-prepare"> =>
    isCheck(r, "remote-prepare") && isBit(r["ballot"]),
  "remote-challenge": (r): r is Fields & RemoteChecked<"remote-challenge"> =>
    isCheck(r, "remote-challenge") && r["status"] === "challenge-matches",
  "remote-receipt": (r): r is Fields & RemoteChecked<"remote-receipt"> =>
    isCheck(r, "remote-receipt") &&
    statuses.includes(r["status"]) &&
    isCount(r["position"]) &&
    isText(r["checkpoint"]),
  "remote-private-audit": (r): r is Fields & RemoteChecked<"remote-private-audit"> =>
    isCheck(r, "remote-private-audit") && isText(r["resultMessage"]),
  "remote-result": (r): r is Fields & RemoteChecked<"remote-result"> =>
    isCheck(r, "remote-result") &&
    isText(r["checkpoint"]) &&
    isCount(r["turnout"]) &&
    isCount(r["yes"]) &&
    isCount(r["no"]),
  "remote-prefix": (r): r is Fields & RemoteChecked<"remote-prefix"> =>
    isCheck(r, "remote-prefix") && isText(r["from"]) && isText(r["to"]),
};
const evidenceNames: Partial<Record<Operation, string>> = {
  "remote-receipt": "safevote-receipt",
  "remote-prefix": "safevote-closing-history",
};
const random = (): Bytes => crypto.getRandomValues(new Uint8Array(32));
const swiftHost = () => globalThis.webkit?.messageHandlers?.safeVote;
const kotlinHost = () => {
  const host = globalThis.SafeVoteAndroid;
  return host?.available() ? host : undefined;
};
function nativeKind(): NativeKind {
  if (swiftHost()) return "swift";
  if (kotlinHost()) return "kotlin";
  return "web";
}

const implementation: PracticeDesk = (() => {
  "use strict";
  const W = SafeVoteWeb,
    { P, Q, G, pow, point, scalar, chunks, hex, raw, coin, word, tag } = W;
  const pending = new Map<number, (response: string) => void>();
  let next = 0;
  globalThis.safeVoteReply = (id, text) => {
    const callback = pending.get(id);
    if (callback) {
      pending.delete(id);
      callback(text);
    }
  };
  async function ask(request: DeskRequest): Promise<unknown> {
    const swift = swiftHost();
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a WKWebView message handler, not window.postMessage
    if (swift) return JSON.parse(await swift.postMessage(JSON.stringify(request)));
    const kotlin = kotlinHost();
    if (!kotlin) return W.evaluate(request);
    const text = await new Promise<string>((resolve, reject) => {
      const id = ++next;
      pending.set(id, resolve);
      try {
        kotlin.submit(id, JSON.stringify(request));
      } catch (error) {
        pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
    return JSON.parse(text);
  }
  async function evaluate<Op extends Operation>(request: DeskRequest<Op>): Promise<Checked<Op>> {
    const answer = await ask(request);
    if (!isFields(answer) || answer["ok"] !== true)
      throw new Error(
        (isFields(answer) && isText(answer["error"]) && answer["error"]) ||
          "verification-unavailable",
      );
    const result = answer["result"],
      op: Op = request[1];
    const guard = results[op];
    if (!isFields(result) || !guard(result) || result.electionPin !== request[2][0].toLowerCase())
      throw new Error("wrong-verifier-response");
    return result;
  }
  async function saveEvidence(
    request: DeskRequest<"remote-prefix" | "remote-receipt">,
  ): Promise<void> {
    const name = evidenceNames[request[1]];
    if (!name) throw new Error("wrong-evidence");
    const text = JSON.stringify(request);
    const swift = globalThis.webkit?.messageHandlers?.saveEvidence,
      kotlin = globalThis.SafeVoteAndroid;
    if (swift) {
      // The Swift host answers each message. A refusal rejects and must reach the caller.
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a WKWebView message handler, not window.postMessage
      await swift.postMessage(text);
      return;
    }
    if (kotlin) {
      kotlin.saveEvidence(text);
      return;
    }
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  async function keyPair(): Promise<Signer> {
    const pair = await crypto.subtle.generateKey(
      {
        name: "RSA-PSS",
        modulusLength: 2048,
        publicExponent: Uint8Array.of(1, 0, 1),
        hash: "SHA-256",
      },
      false,
      ["sign", "verify"],
    );
    const { n } = await crypto.subtle.exportKey("jwk", pair.publicKey);
    if (n === undefined) throw new Error("practice-unavailable");
    const modulus = hex(
      Uint8Array.from(atob(n.replaceAll("-", "+").replaceAll("_", "/")), (v) => v.charCodeAt(0)),
    );
    return {
      modulus,
      sign: async (message: Bytes) =>
        hex(
          new Uint8Array(
            await crypto.subtle.sign({ name: "RSA-PSS", saltLength: 32 }, pair.privateKey, message),
          ),
        ),
    };
  }
  async function merklePath(entries: Bytes[], index: number): Promise<string[]> {
    if (entries.length === 1) return [];
    const k = 2 ** Math.floor(Math.log2(entries.length - 1));
    const l = entries.slice(0, k),
      r = entries.slice(k);
    return index < k
      ? [...(await merklePath(l, index)), hex(await W.tree(r))]
      : [...(await merklePath(r, index - k)), hex(await W.tree(l))];
  }
  async function updateReceipt(
    receipt: DeskRequest<"remote-receipt">,
    history: unknown,
  ): Promise<{ req: Receipt; verified: Checked<"remote-receipt"> }> {
    if (
      receipt[1] !== "remote-receipt" ||
      !list(history) ||
      history.length !== 4 ||
      history[0] !== "safevote-1" ||
      history[1] !== "remote-prefix" ||
      !list(history[2]) ||
      history[2].length !== 2
    )
      throw new Error("wrong-history");
    const original = await evaluate(receipt);
    const [pin, config] = history[2];
    if (pin !== original.electionPin) throw new Error("election-pin-mismatch");
    await evaluate(["safevote-1", "remote-prefix", [pin, config], history[3]]);
    // The verifier has just accepted this body, so these shapes are known to hold.
    const [, close, records] = W.arr(history[3], 3);
    if (W.arr(close, 4)[0] !== "close") throw new Error("close-required");
    const entries = W.arr(records, list(records) ? records.length : 0);
    const slot = original.position;
    const proof =
      slot < entries.length
        ? [
            entries[slot],
            await merklePath(
              entries.map((entry) => raw(entry, 32)),
              slot,
            ),
          ]
        : [];
    if (!list(receipt[3])) throw new Error("wrong-evidence");
    const [signedReceipt, snapshot] = receipt[3];
    const req: Receipt = [
      "safevote-1",
      "remote-receipt",
      receipt[2],
      [signedReceipt, close, proof],
    ];
    const verified = await evaluate(req);
    if (verified.status === "in-close")
      await evaluate(["safevote-1", "remote-prefix", receipt[2], [snapshot, close, entries]]);
    return { req, verified };
  }
  /** The keys that are destroyed once the practice election has closed. */
  interface Authorities {
    issuer: Signer;
    intake: Signer;
    witnesses: Signer[];
    secret: bigint;
    handle: Bytes;
  }
  class Practice implements PracticeSession {
    private authorities: Authorities | null;
    private readonly key: bigint;
    private readonly pin: Bytes;
    readonly trust: [string, unknown[]];
    private rows: AdmissionRow[] = [];
    entries: Bytes[] = [];
    receipts: SlotWire[] = [];
    private serial = 0;
    sealed = false;
    private writing = false;
    private lastCast?: Promise<Receipt> | null;
    lastIssued?: Receipt | null;
    prepared?: { option: Choice; nonce: string; ballot: BitWire } | null;
    private snapshot?: Checkpoint;
    private terminal?: Checkpoint;
    private latestYes?: number | null;
    private draft?: { result: ResultWire; pad: bigint } | null;
    resultRequest?: DeskRequest<"remote-result">;
    private closing?: Promise<DeskRequest<"remote-result">> | null;
    closed?: { cp: Checkpoint; request: DeskRequest<"remote-result"> };

    private constructor(authorities: Authorities, key: bigint, pin: Bytes, config: unknown[]) {
      this.authorities = authorities;
      this.key = key;
      this.pin = pin;
      this.trust = [hex(pin), config];
    }

    static async create(): Promise<Practice> {
      const [issuer, intake, witnesses] = await Promise.all([
        keyPair(),
        keyPair(),
        Promise.all(Array.from({ length: 4 }, keyPair)),
      ]);
      const secret = coin(),
        key = pow(G, secret),
        handle = random();
      const manifest = new TextEncoder().encode(
        "Reading Room Association\nOpen the reading room on Sundays?\nNo\nYes\n",
      );
      const config = [
        hex(random()),
        hex(await W.sha(manifest)),
        hex(await tag("roll", word(1), handle)),
        chunks(key),
        issuer.modulus,
        intake.modulus,
        witnesses.map((x) => x.modulus),
      ];
      const pin = await W.configPin(config);
      return new Practice({ issuer, intake, witnesses, secret, handle }, key, pin, config);
    }
    private live(): Authorities {
      if (!this.authorities) throw new Error("practice-closed");
      return this.authorities;
    }
    request<Op extends Operation, Body>(op: Op, body: Body): DeskRequest<Op, Body> {
      return ["safevote-1", op, this.trust, body];
    }
    async prepare(option: Choice): Promise<void> {
      if (this.sealed || this.rows.length >= 256) throw new Error("practice-closed");
      if (this.writing) throw new Error("operation-in-progress");
      this.writing = true;
      this.lastCast = null;
      this.lastIssued = null;
      this.discard();
      try {
        const nonce = scalar(coin());
        const { ballot } = await evaluate(
          this.request("remote-prepare", [
            option,
            nonce,
            scalar(coin()),
            [scalar(coin()), scalar(coin())],
          ]),
        );
        this.prepared = { option, nonce, ballot };
      } finally {
        this.writing = false;
      }
    }
    discard(): void {
      this.prepared = null;
    }
    async challenge(): Promise<Checked<"remote-challenge">> {
      const b = this.prepared;
      if (this.writing || !b) throw new Error("prepare-again");
      this.discard();
      return evaluate(this.request("remote-challenge", [b.ballot, b.option, b.nonce]));
    }
    private signatures(message: Bytes): Promise<QuorumSignature[]> {
      return Promise.all(
        this.live()
          .witnesses.slice(0, 3)
          .map(async (k, i): Promise<QuorumSignature> => [String(i), await k.sign(message)]),
      );
    }
    async checkpoint(phase: Phase, entries: Bytes[]): Promise<Checkpoint> {
      const root = await W.tree(entries);
      const digest = await tag(phase, this.pin, word(entries.length), root);
      return {
        digest,
        wire: [phase, String(entries.length), hex(root), await this.signatures(digest)],
      };
    }
    cast(): Promise<Receipt> {
      if (this.lastCast) return this.lastCast;
      if (this.writing) throw new Error("operation-in-progress");
      this.writing = true;
      const casting = this.record()
        .catch((e: unknown) => {
          this.lastCast = null;
          throw e;
        })
        .finally(() => {
          this.writing = false;
        });
      this.lastCast = casting;
      return casting;
    }
    private async record(): Promise<Receipt> {
      if (this.lastIssued) {
        await evaluate(this.lastIssued);
        return this.lastIssued;
      }
      if (this.sealed || !this.prepared) throw new Error("prepare-again");
      const { issuer, intake, handle } = this.live();
      const b = this.prepared,
        serial = this.serial + 1,
        index = this.rows.length,
        salt = random();
      const entry = await tag(
        "submission",
        this.pin,
        salt,
        handle,
        word(serial),
        W.ballotBytes(b.ballot),
      );
      const auth = await issuer.sign(await tag("authorize", this.pin, entry));
      const ack = await intake.sign(await tag("receipt", this.pin, word(index), entry));
      const row: AdmissionRow = [hex(handle), String(serial), hex(salt), b.ballot, auth, ack],
        rec: SlotWire = [String(index), hex(entry), ack];
      const entries = [...this.entries, entry],
        snapshot = await this.checkpoint("snapshot", entries);
      const request: Receipt = this.request("remote-receipt", [
        rec,
        snapshot.wire,
        [hex(entry), await merklePath(entries, index)],
      ]);
      this.rows.push(row);
      this.entries = entries;
      this.receipts.push(rec);
      this.snapshot = snapshot;
      this.latestYes = b.option === "yes" ? 1 : 0;
      this.serial = serial;
      this.discard();
      this.lastIssued = request;
      await evaluate(request);
      return request;
    }
    async currentReceipt(): Promise<Receipt> {
      const i = this.receipts.length - 1,
        rec = this.receipts[i],
        entry = this.entries[i],
        cp = this.closed?.cp ?? this.snapshot;
      if (!rec || !entry || !cp) throw new Error("no-practice-receipt");
      return this.request("remote-receipt", [
        rec,
        cp.wire,
        [hex(entry), await merklePath(this.entries, i)],
      ]);
    }
    closingHistory(): History {
      if (!this.closed) throw new Error("close-required");
      const close = this.closed.cp.wire;
      return this.request("remote-prefix", [close, close, this.entries.map(hex)]);
    }
    close(): Promise<DeskRequest<"remote-result">> {
      if (this.writing) throw new Error("operation-in-progress");
      if (!this.closing) {
        this.sealed = true;
        this.discard();
        this.closing = this.finish().catch((error: unknown) => {
          this.closing = null;
          throw error;
        });
      }
      return this.closing;
    }
    private async finish(): Promise<DeskRequest<"remote-result">> {
      const cp = (this.terminal ??= await this.checkpoint("close", this.entries));
      const { result, pad } = (this.draft ??= await this.draftResult(cp));
      let request = this.resultRequest;
      if (!request) {
        const audit = await evaluate(
          this.request("remote-private-audit", [
            cp.wire,
            result,
            [hex(this.live().handle)],
            this.rows,
            scalar(pad),
          ]),
        );
        const sigs = await this.signatures(raw(audit.resultMessage, 32));
        request = this.request("remote-result", [cp.wire, result, sigs]);
        this.resultRequest = request;
      }
      await evaluate(request);
      this.closed = { cp, request };
      this.authorities = null;
      this.rows = [];
      this.draft = null;
      this.latestYes = null;
      return request;
    }
    private async draftResult(cp: Checkpoint): Promise<{ result: ResultWire; pad: bigint }> {
      const last = this.rows.at(-1),
        turnout = last ? 1 : 0,
        yes = this.latestYes ?? 0;
      const [x, y] = last ? W.cipher(last[3][0]) : [1n, 1n];
      let pad: bigint, a: bigint;
      do {
        pad = coin();
        a = (pow(G, pad) * x) % P;
      } while (a === 1n);
      const b = (pow(this.key, pad) * y) % P;
      const stmt = await tag("aggregate", cp.digest, word(turnout), point(a), point(b));
      const w = coin(),
        c = W.num(await tag("decrypt", stmt, word(yes), point(pow(G, w)), point(pow(a, w)))) % Q;
      const result: ResultWire = [
        String(turnout),
        [chunks(a), chunks(b)],
        String(yes),
        [scalar(c), scalar((w + Q - ((c * this.live().secret) % Q)) % Q)],
      ];
      return { result, pad };
    }
  }
  return { Practice, evaluate, nativeKind, saveEvidence, updateReceipt };
})();

declare global {
  var SafeVoteDesk: PracticeDesk;
}
globalThis.SafeVoteDesk = implementation;
