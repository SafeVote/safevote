/* Disposable, on-device election authorities for the practice flow. */
export type Choice = "yes" | "no";
export type ReceiptStatus =
  | "in-close"
  | "in-snapshot"
  | "awaiting-publication"
  | "outside-close"
  | "slot-conflict";
type Responses = {
  "remote-prepare": { ballot: unknown[] };
  "remote-challenge": { status: "challenge-matches" };
  "remote-receipt": { status: ReceiptStatus; position: number; checkpoint: string };
  "remote-private-audit": { resultMessage: string };
  "remote-result": { turnout: number; yes: number; no: number; checkpoint: string };
  "remote-prefix": { from: string; to: string };
};
type Operation = keyof Responses;
export type DeskRequest<Op extends Operation = Operation, Body = unknown> = [
  "safevote-1",
  Op,
  [string, unknown],
  Body,
];
export type Checked<Op extends Operation> = Responses[Op] & { check: Op; electionPin: string };
type Bytes = Uint8Array<ArrayBuffer>;
type Checkpoint = { digest: Bytes; wire: ["snapshot" | "close", string, string, string[][]] };
type History = DeskRequest<"remote-prefix", [Checkpoint["wire"], Checkpoint["wire"], string[]]>;
type Receipt = DeskRequest<"remote-receipt", [unknown, unknown, unknown]>;

const implementation = (() => {
  "use strict";
  const W = SafeVoteWeb,
    { P, Q, G, pow, point, scalar, chunks, hex, raw, coin, word, tag } = W;
  const random = () => crypto.getRandomValues(new Uint8Array(32));
  const pending = new Map<number, (response: string) => void>();
  let next = 0;
  globalThis.safeVoteReply = (id, text) => {
    const callback = pending.get(id);
    if (callback) {
      pending.delete(id);
      callback(text);
    }
  };
  function nativeKind() {
    if (globalThis.webkit?.messageHandlers?.safeVote) return "swift";
    if (globalThis.SafeVoteAndroid?.available()) return "kotlin";
    return "web";
  }
  async function evaluate<Op extends Operation>(request: DeskRequest<Op>): Promise<Checked<Op>> {
    let answer;
    switch (nativeKind()) {
      case "swift":
        answer = JSON.parse(
          await webkit.messageHandlers.safeVote.postMessage(JSON.stringify(request)),
        );
        break;
      case "kotlin": {
        const text = await new Promise<string>((resolve, reject) => {
          const id = ++next;
          pending.set(id, resolve);
          try {
            SafeVoteAndroid.submit(id, JSON.stringify(request));
          } catch (error) {
            pending.delete(id);
            reject(error);
          }
        });
        answer = JSON.parse(text);
        break;
      }
      default:
        answer = await W.evaluate(request);
    }
    if (answer.ok !== true) throw new Error(answer.error || "verification-unavailable");
    if (
      answer.result.check !== request[1] ||
      answer.result.electionPin !== request[2][0].toLowerCase()
    )
      throw new Error("wrong-verifier-response");
    return answer.result;
  }
  function saveEvidence(request: DeskRequest<"remote-prefix" | "remote-receipt">) {
    const name = {
      "remote-receipt": "safevote-receipt",
      "remote-prefix": "safevote-closing-history",
    }[request[1]];
    if (!name) throw new Error("wrong-evidence");
    const text = JSON.stringify(request);
    if (globalThis.webkit?.messageHandlers?.saveEvidence)
      return webkit.messageHandlers.saveEvidence.postMessage(text);
    if (globalThis.SafeVoteAndroid) return SafeVoteAndroid.saveEvidence(text);
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  async function keyPair() {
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
  async function updateReceipt(receipt: DeskRequest<"remote-receipt">, history: unknown) {
    if (
      receipt[1] !== "remote-receipt" ||
      !Array.isArray(history) ||
      history.length !== 4 ||
      history[0] !== "safevote-1" ||
      history[1] !== "remote-prefix" ||
      !Array.isArray(history[2]) ||
      history[2].length !== 2
    )
      throw new Error("wrong-history");
    const original = await evaluate(receipt);
    if (history[2][0] !== original.electionPin) throw new Error("election-pin-mismatch");
    await evaluate(history as History);
    const [, close, entries] = history[3];
    if (close[0] !== "close") throw new Error("close-required");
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
    if (!Array.isArray(receipt[3])) throw new Error("wrong-evidence");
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
  class Practice {
    roles: Awaited<ReturnType<typeof keyPair>>[];
    secret: bigint;
    key: bigint;
    handle: Bytes;
    config: unknown[];
    pin: Bytes;
    trust: [string, unknown[]];
    rows: [string, string, string, unknown[], string, string][] = [];
    entries: Bytes[] = [];
    receipts: string[][] = [];
    serial = 0;
    sealed = false;
    writing = false;
    lastCast?: Promise<Receipt>;
    lastIssued?: Receipt;
    prepared?: { option: Choice; nonce: string; ballot: unknown[] };
    snapshot?: Checkpoint;
    terminal?: Checkpoint;
    latestYes?: number;
    draft?: { result: unknown[]; pad: bigint };
    resultRequest?: DeskRequest<"remote-result">;
    closing?: Promise<DeskRequest<"remote-result">>;
    closed?: { cp: Checkpoint; request: DeskRequest<"remote-result"> };

    private constructor() {}

    static async create() {
      const k = await Promise.all(Array.from({ length: 6 }, keyPair));
      const d = new Practice();
      d.roles = k;
      d.secret = coin();
      d.key = pow(G, d.secret);
      d.handle = random();
      const manifest = new TextEncoder().encode(
        "Reading Room Association\nOpen the reading room on Sundays?\nNo\nYes\n",
      );
      d.config = [
        hex(random()),
        hex(await W.sha(manifest)),
        hex(await tag("roll", word(1), d.handle)),
        chunks(d.key),
        k[0].modulus,
        k[1].modulus,
        k.slice(2).map((x) => x.modulus),
      ];
      d.pin = await W.configPin(d.config);
      d.trust = [hex(d.pin), d.config];
      return d;
    }
    request<Op extends Operation, Body>(op: Op, body: Body): DeskRequest<Op, Body> {
      return ["safevote-1", op, this.trust, body];
    }
    async prepare(option: Choice) {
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
    discard() {
      this.prepared = null;
    }
    async challenge() {
      const b = this.prepared;
      if (this.writing || !b) throw new Error("prepare-again");
      this.discard();
      return evaluate(this.request("remote-challenge", [b.ballot, b.option, b.nonce]));
    }
    signatures(message: Bytes) {
      return Promise.all(
        this.roles.slice(2, 5).map(async (k, i) => [String(i), await k.sign(message)]),
      );
    }
    async checkpoint(phase: "snapshot" | "close", entries: Bytes[]): Promise<Checkpoint> {
      const root = await W.tree(entries);
      const digest = await tag(phase, this.pin, word(entries.length), root);
      return {
        digest,
        wire: [phase, String(entries.length), hex(root), await this.signatures(digest)],
      };
    }
    cast() {
      if (this.lastCast) return this.lastCast;
      if (this.writing) throw new Error("operation-in-progress");
      this.writing = true;
      this.lastCast = this.record()
        .catch((e) => {
          this.lastCast = null;
          throw e;
        })
        .finally(() => {
          this.writing = false;
        });
      return this.lastCast;
    }
    async record(): Promise<Receipt> {
      if (this.lastIssued) {
        await evaluate(this.lastIssued);
        return this.lastIssued;
      }
      if (this.sealed || !this.prepared) throw new Error("prepare-again");
      const b = this.prepared,
        serial = this.serial + 1,
        index = this.rows.length,
        salt = random();
      const entry = await tag(
        "submission",
        this.pin,
        salt,
        this.handle,
        word(serial),
        W.ballotBytes(b.ballot),
      );
      const auth = await this.roles[0].sign(await tag("authorize", this.pin, entry));
      const ack = await this.roles[1].sign(await tag("receipt", this.pin, word(index), entry));
      const row: Practice["rows"][number] = [
          hex(this.handle),
          String(serial),
          hex(salt),
          b.ballot,
          auth,
          ack,
        ],
        rec = [String(index), hex(entry), ack];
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
      const i = this.receipts.length - 1;
      if (i < 0) throw new Error("no-practice-receipt");
      const cp = this.closed?.cp ?? this.snapshot;
      return this.request("remote-receipt", [
        this.receipts[i],
        cp.wire,
        [hex(this.entries[i]), await merklePath(this.entries, i)],
      ]);
    }
    closingHistory(): History {
      if (!this.closed) throw new Error("close-required");
      const close = this.closed.cp.wire;
      return this.request("remote-prefix", [close, close, this.entries.map(hex)]);
    }
    close() {
      if (this.writing) throw new Error("operation-in-progress");
      if (!this.closing) {
        this.sealed = true;
        this.discard();
        this.closing = this.finish().catch((error) => {
          this.closing = null;
          throw error;
        });
      }
      return this.closing;
    }
    async finish() {
      const cp = (this.terminal ??= await this.checkpoint("close", this.entries));
      if (!this.draft) this.draft = await this.draftResult(cp);
      const { result, pad } = this.draft;
      if (!this.resultRequest) {
        const audit = await evaluate(
          this.request("remote-private-audit", [
            cp.wire,
            result,
            [hex(this.handle)],
            this.rows,
            scalar(pad),
          ]),
        );
        const sigs = await this.signatures(raw(audit.resultMessage, 32));
        this.resultRequest = this.request("remote-result", [cp.wire, result, sigs]);
      }
      await evaluate(this.resultRequest);
      this.closed = { cp, request: this.resultRequest };
      this.secret = null;
      this.roles = null;
      this.rows = [];
      this.handle = null;
      this.draft = null;
      this.latestYes = null;
      return this.resultRequest;
    }
    async draftResult(cp: Checkpoint) {
      const turnout = this.rows.length ? 1 : 0,
        yes = this.latestYes ?? 0;
      const [x, y] = turnout ? W.cipher(this.rows.at(-1)[3][0]) : [1n, 1n];
      let pad, a;
      do {
        pad = coin();
        a = (pow(G, pad) * x) % P;
      } while (a === 1n);
      const b = (pow(this.key, pad) * y) % P;
      const stmt = await tag("aggregate", cp.digest, word(turnout), point(a), point(b));
      const w = coin(),
        c = W.num(await tag("decrypt", stmt, word(yes), point(pow(G, w)), point(pow(a, w)))) % Q;
      const result = [
        String(turnout),
        [chunks(a), chunks(b)],
        String(yes),
        [scalar(c), scalar((w + Q - ((c * this.secret) % Q)) % Q)],
      ];
      return { result, pad };
    }
  }
  return { Practice, evaluate, nativeKind, saveEvidence, updateReceipt };
})();

declare global {
  var SafeVoteDesk: typeof implementation;
}
globalThis.SafeVoteDesk = implementation;
export {};
