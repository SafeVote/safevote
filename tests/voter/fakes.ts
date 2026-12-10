/* A made-up world for the voter session to run in: a service, a device and a protocol library
   that do only what a test needs, and that write down every call in the order it was made.

   Nothing here is cryptography. A signature is a string that names what was signed and by whom,
   so a test can tell a check that was made from one that was skipped. A sealed choice is a token
   that only this world can open. Every voter, key and election is made up. */
import { createHash } from "node:crypto";
import type {
  Address,
  Box,
  Count,
  Files,
  History,
  Keepsake,
  Log,
  Mark,
  Ports,
  Reply,
  SavedBallots,
  Service,
  Vault,
  Verifier,
} from "../../remote/client/logic/ports.ts";
import type {
  CastBody,
  ContestBallot,
  Credential,
  CredentialFile,
  Draft,
  Envelope,
  Receipt,
} from "../../remote/protocol.ts";
import type { ReceiptOutcome, RecountSummary } from "../../remote/recount.ts";
import type { Picked } from "../../ui/session.ts";

/**
 * Values that no state and no line of the log may hold. Each is planted where the real thing
 * would be, and is easy to find again: in a key file and an unlocked key, in every passphrase, in
 * every sealed ballot and in the randomness that sealed it.
 */
export const secrets: {
  readonly key: string;
  readonly passphrase: string;
  readonly draft: string;
  readonly opening: string;
} = {
  key: "PLANTED-KEY",
  passphrase: "planted-passphrase",
  draft: "PLANTED-DRAFT",
  opening: "918273645",
};

/** An election as a service runs it. `races` are the contests as the organizer wrote them. */
export interface Running {
  readonly pin: string;
  readonly title: string;
  readonly races: readonly (readonly [name: string, choices: readonly string[]])[];
  /** When voting opens and closes, in seconds since 1970. */
  readonly start: number;
  readonly stop: number;
}
/** A practice election with two contests. */
export const cedar: Running = {
  pin: "c0de".repeat(16),
  title: "Cedar County rehearsal",
  races: [
    ["Representative", ["River Chen", "Alex Taylor", "Morgan Reed"]],
    ["Library improvement measure", ["Yes", "No"]],
  ],
  start: 1_796_659_200,
  stop: 1_797_048_000,
};
/** Another election, which the service of a test does not run unless the test says so. */
export const maple: Running = {
  pin: "ab12".repeat(16),
  title: "Maple Ridge rehearsal",
  races: [["Board seat", ["Sam Ortiz", "Dana Whitfield"]]],
  start: cedar.start,
  stop: cedar.stop,
};

/** One call of a port, or one screen shown, in the order they happened. */
export interface Call {
  readonly name: string;
  readonly detail: unknown;
}
/** One line of the log. */
export interface Logged {
  readonly kind: "defect" | "refusal";
  readonly cause: unknown;
}
/** A made-up voter: the key file, where the device keeps it, and the passphrase that opens it. */
export interface Voter {
  readonly voter: string;
  readonly passphrase: string;
  readonly file: CredentialFile;
  readonly picked: Picked;
}
/** What the service holds of one ballot. */
interface Admission {
  readonly voter: string;
  readonly revision: number;
  readonly slot: number;
  readonly envelope: Envelope;
  readonly receipt: Receipt;
  /** The ballot as it arrived, to tell the same ballot sent again from another one. */
  readonly packet: string;
}
/** An answer a test puts in place of the next one: a reply, a failure, or a reply made from the request. */
export type Answer = Reply | Error | ((body: unknown) => Reply);
/** A request that waits until the test lets it go on. */
export interface Hold {
  /** Resolves once the request has been made. */
  readonly reached: Promise<void>;
  readonly release: () => void;
}
type Path = "/election" | "/directory" | "/status" | "/cast" | "/record";
/** One entry of the tab's history. */
interface Entry {
  readonly mark: Mark | null;
  /** The election code in the address of the entry, as it is written there. */
  readonly linked: string | null;
}
type FakeConfig = [
  kind: "fake-config",
  pin: string,
  title: string,
  races: [name: string, choices: string[]][],
  start: number,
  stop: number,
];

const list = (value: unknown): value is unknown[] => Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string";
function need(ok: unknown, message = "invalid-record"): asserts ok {
  if (!ok) throw Error(message);
}
const isConfig = (value: unknown): value is FakeConfig =>
  list(value) &&
  value.length === 6 &&
  value[0] === "fake-config" &&
  text(value[1]) &&
  text(value[2]) &&
  list(value[3]) &&
  value[3].every(
    (race) =>
      list(race) && race.length === 2 && text(race[0]) && list(race[1]) && race[1].every(text),
  ) &&
  typeof value[4] === "number" &&
  typeof value[5] === "number";
const isReceipt = (value: unknown): value is Receipt =>
  list(value) && value.length === 5 && value.every(text);
const isEnvelope = (value: unknown): value is Envelope =>
  list(value) &&
  value.length === 2 &&
  text(value[1]) &&
  list(value[0]) &&
  value[0].length === 3 &&
  text(value[0][0]) &&
  text(value[0][1]) &&
  list(value[0][2]);
const digest = (...parts: readonly string[]): string =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const hex = (bytes: ArrayLike<number>): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const bytesOf = (source: BufferSource): Uint8Array =>
  source instanceof ArrayBuffer
    ? new Uint8Array(source)
    : new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
const configOf = (running: Running): FakeConfig => [
  "fake-config",
  running.pin,
  running.title,
  running.races.map(([name, choices]): [string, string[]] => [name, [...choices]]),
  running.start,
  running.stop,
];
/** How a ballot appears in the record. */
const trackerOf = (pin: string, body: unknown): string =>
  digest("tracker", pin, JSON.stringify(body));
const signatureOf = (voter: string, tracker: string): string => `signed:${voter}:${tracker}`;
const intakeSignature = (pin: string, slot: string, time: string, tracker: string): string =>
  "intake:" + digest(pin, slot, time, tracker);
/** One contest of a sealed ballot. Only the token says anything, and only to this world. */
const sealedContest = (token: string): ContestBallot => [
  [
    [
      [
        [token, "0"],
        ["0", "0"],
      ],
      ["0", "0"],
      ["0", "0"],
    ],
  ],
  ["0", "0"],
];
function tokenOf(contest: unknown): string {
  let inner: unknown = contest;
  for (let depth = 0; depth < 5; depth++) {
    need(list(inner));
    inner = inner[0];
  }
  need(text(inner));
  return inner;
}

/** Parses a canonical decimal below 2^32, as the library does. */
function number(value: unknown): number {
  need(text(value) && /^(?:0|[1-9][0-9]*)$/.test(value) && Number(value) < 2 ** 32);
  return Number(value);
}
/** Splits text into the lines of a record, wherever the pieces end. */
async function* lines(
  chunks: AsyncIterable<string> | Iterable<string>,
): AsyncGenerator<string, void, void> {
  let rest = "";
  for await (const chunk of chunks) {
    const parts = (rest + chunk).split("\n");
    rest = parts.pop() ?? "";
    yield* parts;
  }
  need(rest === "");
}
const keptUnder = (election: string, voter: string): string => `${election}.${voter}`;
function raise(cause: Error | undefined): void {
  if (cause) throw cause;
}

// One key stands in for every unlocked voting key. It signs nothing here.
const unlockedKey: CryptoKey = await crypto.subtle.generateKey(
  { name: "HMAC", hash: "SHA-256" },
  false,
  ["sign"],
);

export interface WorldOptions {
  /** The election code in the address the page opens with, as it is written there. */
  readonly linked?: string;
  /** True for a copy of the page that was opened from disk. */
  readonly offline?: boolean;
  /** True when the device can keep a key behind a passkey. */
  readonly passkeys?: boolean;
}

export class World {
  /** Every call of a port in order. A test adds the screens that were shown. */
  readonly calls: Call[] = [];
  readonly logs: Logged[] = [];
  private taken = 0;

  /* The device. */

  /** The time on the device, in milliseconds since 1970. Voting is open. */
  now: number = (cedar.start + 3600) * 1000;
  /** The saved ballots, by election and voter. */
  readonly kept: Map<string, string> = new Map();
  /** What of the storage the device refuses. */
  readonly storage: { read: boolean; write: boolean; remove: boolean } = {
    read: true,
    write: true,
    remove: true,
  };
  /** True when the device can keep a key behind a passkey. */
  passkeys: boolean;
  /** The keys kept behind a passkey, by election. */
  readonly vaulted: Map<string, { readonly file: unknown; readonly passphrase: string }> =
    new Map();
  /** What the vault fails with, for as long as it is set. */
  readonly vaultFails: {
    has?: Error | undefined;
    save?: Error | undefined;
    forget?: Error | undefined;
    unlock?: Error | undefined;
  } = {};
  /** The files the person can pick. Null is a file that can no longer be read. */
  readonly contents: Map<string, string | null> = new Map();
  /** The files handed to the person to save. */
  readonly handed: { readonly file: Keepsake; readonly name: string }[] = [];
  /** False where the tab refuses changes to its history. */
  historyUsable = true;
  /** Called after each move through the history, as a browser tells the page. */
  moved: () => Promise<unknown> = () => Promise.resolve();
  /** True when the page hears of a move it asked for only after it has gone on. */
  tellsLate = false;
  private entries: Entry[];
  private index = 0;
  private readonly offline: boolean;
  private readonly moves: Set<Promise<unknown>> = new Set();

  /* The service. */

  /** The election the service runs. */
  election: Running = cedar;
  /** False while the service cannot be reached. */
  reachable = true;
  /** How far the clock of the service is ahead of the device, in milliseconds. */
  ahead = 0;
  /** False for a service that does not say when it answered. */
  dated = true;
  /** The organizer's site the service names, if it names one. */
  organizer: unknown = undefined;
  /** The public keys of the voters on the roll. */
  readonly roll: Set<string> = new Set();
  /**
   * What the service answers a ballot with: its receipt, a receipt it did not sign, or a signed
   * receipt for another ballot.
   */
  receipts: "true" | "unsigned" | "other" = "true";
  /** True while the archive confirms no ballot, so that every new one waits. */
  archiveSlow = false;
  /** The voters whose latest ballot the archive has not confirmed. */
  readonly archiving: Set<string> = new Set();
  /** The record as it is published, line by line. Null until it is. */
  record: string[] | null = null;
  /** What the recount says of a receipt that it would otherwise count, by tracker. */
  readonly disputes: Map<string, ReceiptOutcome> = new Map();
  private readonly admitted: Admission[] = [];
  private readonly scripted: Map<Path, Answer[]> = new Map();
  private readonly holds: Map<
    Path,
    { readonly arrive: () => void; readonly opened: Promise<void> }[]
  > = new Map();

  /* The protocol library. */

  /** True while a ballot is sealed to another choice than the voter's. */
  sealWrong = false;
  /** What a call of the library fails with, for as long as it is set. */
  readonly boxFails: {
    checkBody?: Error | undefined;
    authorize?: Error | undefined;
    prepare?: Error | undefined;
    register?: Error | undefined;
  } = {};
  private readonly keys: Map<
    string,
    { readonly file: CredentialFile; readonly passphrase: string }
  > = new Map();
  private readonly sealed: Map<string, number> = new Map();
  private made = 0;
  private drafts = 0;
  private picks = 0;

  readonly ports: Ports;

  constructor(options: WorldOptions = {}) {
    this.offline = options.offline === true;
    this.passkeys = options.passkeys === true;
    this.entries = [{ mark: null, linked: options.linked ?? null }];
    this.ports = {
      service: this.service(),
      saved: this.saved(),
      clock: { now: () => this.now },
      box: this.box(),
      verifier: this.verifier(),
      count: this.count(),
      vault: this.vault(),
      files: this.files(),
      history: this.history(),
      log: this.log(),
    };
  }

  /** The names of the calls from a position on. */
  names(from = 0): string[] {
    return this.calls.slice(from).map((call) => call.name);
  }
  /** The lines of the log that no earlier call returned. A test takes the ones it expects. */
  logged(): Logged[] {
    const fresh = this.logs.slice(this.taken);
    this.taken = this.logs.length;
    return fresh;
  }
  /** The calls of one name. */
  called(name: string): Call[] {
    return this.calls.filter((call) => call.name === name);
  }
  private note(name: string, detail?: unknown): void {
    this.calls.push({ name, detail });
  }

  /* What a test arranges. */

  /** Set the clock of the device to a moment before, during or after the voting. */
  at(when: "early" | "open" | "closed"): void {
    const { start, stop } = this.election;
    this.now =
      (when === "early" ? start - 3600 : when === "open" ? start + 3600 : stop + 3600) * 1000;
  }
  /** A voter with a key file on the device. On the roll unless the test says otherwise. */
  voter(enrolled = true): Voter {
    const serial = ++this.made;
    const voter = `voter-key-${serial}`;
    const passphrase = `${secrets.passphrase}-${serial}`;
    const file: CredentialFile = [
      "sv-key-1",
      voter,
      `salt-${serial}`,
      `iv-${serial}`,
      `${secrets.key}-wrapped-${serial}`,
    ];
    this.keys.set(voter, { file, passphrase });
    if (enrolled) this.roll.add(voter);
    return {
      voter,
      passphrase,
      file,
      picked: this.file(`key-${serial}.json`, JSON.stringify(file)),
    };
  }
  /** A file the person can pick. Null content is a file that can no longer be read. */
  file(name: string, content: string | null, size?: number): Picked {
    const id = `picked-${++this.picks}`;
    this.contents.set(id, content);
    return { id, name, size: size ?? (content === null ? 0 : Buffer.byteLength(content)) };
  }
  /** Put answers in place of the next ones the service gives on a path. */
  answer(path: Path, ...answers: readonly Answer[]): void {
    this.scripted.set(path, [...(this.scripted.get(path) ?? []), ...answers]);
  }
  /** Take back every answer that was put in place and not yet given. */
  forgetAnswers(): void {
    this.scripted.clear();
  }
  /** Make the next request on a path wait until it is released. */
  hold(path: Path): Hold {
    const arrived = Promise.withResolvers<void>();
    const opened = Promise.withResolvers<void>();
    const waiting = this.holds.get(path) ?? [];
    waiting.push({ arrive: () => arrived.resolve(), opened: opened.promise });
    this.holds.set(path, waiting);
    return { reached: arrived.promise, release: () => opened.resolve() };
  }
  /** A reply of the service, stamped with its time. */
  reply(status: number, value: unknown): Reply {
    return { status, value, served: this.dated ? this.now + this.ahead : null };
  }
  /** A reply that refuses the request for a reason the service names. */
  refusal(status: number, code: string): Reply {
    return this.reply(status, { error: code });
  }
  /** What the service holds of a voter, oldest first. */
  held(voter: string): readonly Admission[] {
    return this.admitted.filter((one) => one.voter === voter);
  }
  /** Close the election and publish its record. */
  publish(): void {
    // The ballots of the election this service runs now. A test can have it run another one.
    const ballots = this.admitted.filter((one) => one.receipt[0] === this.election.pin);
    const rows: unknown[] = [["start", configOf(this.election)]];
    for (const one of ballots) rows.push(["cast", one.envelope, one.receipt]);
    rows.push(["close", digest(...rows.map((row) => JSON.stringify(row)))]);
    rows.push(["tally", this.totals(this.election.races, ballots)]);
    this.record = rows.map((row) => JSON.stringify(row) + "\n");
  }
  /** A ballot as a voter's own device would send it. Returns the receipt the service made for it. */
  async admit(voter: Voter, marks: readonly number[]): Promise<Receipt> {
    const e = await this.ports.box.election(this.election.pin, configOf(this.election));
    const revision = this.held(voter.voter).length + 1;
    const draft = await this.ports.box.prepare(e, voter.voter, revision, marks);
    const credential = await this.ports.box.unlock(voter.file, voter.passphrase);
    const packet = await this.ports.box.authorize(e, credential, draft.body);
    const before = this.admitted.length;
    this.cast(JSON.parse(JSON.stringify(packet)));
    const made = this.admitted[before];
    need(made, "not-admitted");
    return made.receipt;
  }
  /**
   * The page is loaded again in the same tab. The entries of the history stay, and none of them
   * is one the new page wrote.
   */
  reload(): void {
    this.entries = this.entries.map((entry) => ({ mark: null, linked: entry.linked }));
  }
  /** The person moves through the history of the tab, as with Back and Forward. */
  travel(delta: number): Promise<unknown> {
    const to = this.index + delta;
    if (to < 0 || to >= this.entries.length) return Promise.resolve();
    this.index = to;
    return this.tell();
  }
  /** The person types an address that differs only in the election it links. */
  visit(linked: string | null): Promise<unknown> {
    this.entries = [...this.entries.slice(0, this.index + 1), { mark: null, linked }];
    this.index++;
    return this.tell();
  }
  /** How many entries the history has, and which one the person is on. */
  position(): { readonly at: number; readonly length: number; readonly linked: string | null } {
    return { at: this.index, length: this.entries.length, linked: this.here().linked };
  }
  /** Resolves once the page has heard of every move. */
  async settled(): Promise<void> {
    while (this.moves.size > 0) await Promise.all(this.moves);
  }
  private here(): Entry {
    const entry = this.entries[this.index];
    need(entry, "no-entry");
    return entry;
  }
  private later(): void {
    const { promise, resolve } = Promise.withResolvers<unknown>();
    setImmediate(() => resolve(this.moved()));
    void this.track(promise);
  }
  private tell(): Promise<unknown> {
    return this.track(this.moved());
  }
  private track(told: Promise<unknown>): Promise<unknown> {
    this.moves.add(told);
    const forget = (): void => {
      this.moves.delete(told);
    };
    void told.then(forget, forget);
    return told;
  }

  /* The ports. */

  private async pass(path: Path): Promise<void> {
    const hold = this.holds.get(path)?.shift();
    if (!hold) return;
    hold.arrive();
    await hold.opened;
  }
  private service(): Service {
    return {
      ask: async (path, body) => {
        // What is sent is kept as the text that goes on the wire.
        this.note(`service ${path}`, body === undefined ? undefined : JSON.stringify(body));
        await this.pass(path);
        const scripted = this.scripted.get(path)?.shift();
        if (scripted instanceof Error) throw scripted;
        if (typeof scripted === "function") return scripted(body);
        if (scripted !== undefined) return scripted;
        if (!this.reachable) throw Error("connection");
        const sent: unknown = body === undefined ? undefined : JSON.parse(JSON.stringify(body));
        if (path === "/election")
          return this.reply(200, [this.election.pin, configOf(this.election)]);
        if (path === "/directory")
          return this.organizer === undefined
            ? this.refusal(404, "not-found")
            : this.reply(200, { organizerUrl: this.organizer });
        if (path === "/status") return this.status(sent);
        return this.cast(sent);
      },
      record: async () => {
        this.note("service /record");
        await this.pass("/record");
        const scripted = this.scripted.get("/record")?.shift();
        if (scripted instanceof Error) throw scripted;
        if (!this.reachable) throw Error("connection");
        if (this.record === null) return null;
        return this.pieces(this.record.join(""));
      },
    };
  }
  private status(sent: unknown): Reply {
    const [voter, , , signature] = list(sent) ? sent : [];
    if (!text(voter) || signature !== `status:${voter}`)
      return this.refusal(403, "invalid-status-proof");
    if (!this.roll.has(voter)) return this.refusal(403, "unknown-key");
    if (this.archiving.has(voter)) return this.reply(202, { state: "pending" });
    const last = this.held(voter).at(-1);
    return this.reply(200, last ? [last.envelope, last.receipt] : null);
  }
  private cast(sent: unknown): Reply {
    if (!isEnvelope(sent)) return this.refusal(400, "invalid-request");
    const [body, signature] = sent;
    const voter = body[0],
      revision = Number(body[1]),
      packet = JSON.stringify(sent);
    if (!this.roll.has(voter)) return this.refusal(403, "unknown-key");
    const tracker = trackerOf(this.election.pin, body);
    if (signature !== signatureOf(voter, tracker)) return this.refusal(400, "invalid-signature");
    const before = this.held(voter);
    const same = before.find((one) => one.revision === revision);
    // The same ballot sent again gets the answer it got before. Another one in its place is refused.
    if (same && same.packet !== packet) return this.refusal(409, "revision-conflict");
    if (same)
      return this.archiving.has(voter)
        ? this.reply(202, { state: "pending" })
        : this.reply(200, this.handedOut(same.receipt));
    if (revision !== before.length + 1) return this.refusal(409, "revision-conflict");
    const second = Math.floor((this.now + this.ahead) / 1000);
    if (second < this.election.start || second >= this.election.stop || this.record !== null)
      return this.refusal(410, "outside-window");
    const slot = String(this.admitted.length + 1),
      time = String(second);
    const receipt: Receipt = [
      this.election.pin,
      slot,
      time,
      tracker,
      intakeSignature(this.election.pin, slot, time, tracker),
    ];
    this.admitted.push({
      voter,
      revision,
      slot: this.admitted.length + 1,
      envelope: sent,
      receipt,
      packet,
    });
    if (!this.archiveSlow) return this.reply(200, this.handedOut(receipt));
    this.archiving.add(voter);
    return this.reply(202, { state: "pending" });
  }
  /** The receipt as this service hands it out, which a test can make a lie. */
  private handedOut(receipt: Receipt): Receipt {
    const [pin, slot, time, tracker, signature] = receipt;
    if (this.receipts === "unsigned") return [pin, slot, time, tracker, signature + "0"];
    if (this.receipts === "true") return receipt;
    const another = digest("another ballot", tracker);
    return [pin, slot, time, another, intakeSignature(pin, slot, time, another)];
  }
  /** The votes for each choice of each contest, counting the latest ballot of each voter. */
  private totals(
    races: Running["races"],
    ballots: readonly { readonly voter: string; readonly envelope: Envelope }[],
  ): number[] {
    const latest = new Map<string, Envelope>();
    for (const one of ballots) latest.set(one.voter, one.envelope);
    const counts = races.map(([, choices]) => Array.from({ length: choices.length + 1 }, () => 0));
    for (const [body] of latest.values())
      for (const [index, contest] of body[2].entries()) {
        const choice = this.sealed.get(tokenOf(contest));
        const row = counts[index];
        need(choice !== undefined && row?.[choice] !== undefined);
        row[choice] = (row[choice] ?? 0) + 1;
      }
    return counts.flat();
  }
  private async *pieces(whole: string): AsyncGenerator<string, void, void> {
    // Pieces end where they happen to, not at the end of a line.
    for (let from = 0; from < whole.length; from += 97) {
      await Promise.resolve();
      yield whole.slice(from, from + 97);
    }
  }
  private saved(): SavedBallots {
    return {
      read: (election, voter) => {
        this.note("saved.read");
        if (!this.storage.read) throw Error("storage-refused");
        return this.kept.get(keptUnder(election, voter)) ?? null;
      },
      write: (election, voter, packet) => {
        this.note("saved.write", packet);
        if (!this.storage.write) throw Error("storage-refused");
        this.kept.set(keptUnder(election, voter), packet);
      },
      remove: (election, voter) => {
        this.note("saved.remove");
        if (!this.storage.remove) throw Error("storage-refused");
        this.kept.delete(keptUnder(election, voter));
      },
    };
  }
  private box(): Box {
    return {
      need,
      number,
      election: (pin, config) => {
        this.note("box.election", pin);
        need(isConfig(config));
        need(config[1] === pin, "election-pin-mismatch");
        const [, , title, races, start, stop] = config;
        const contests = races.map(([name, choices]) => ({
          name,
          choices: [...choices, "Leave blank"],
        }));
        return Promise.resolve({
          pin,
          bytes: new Uint8Array(0),
          title,
          contests,
          width: contests.reduce((sum, contest) => sum + contest.choices.length, 0),
          start,
          stop,
          eligible: this.roll.size,
          roll: "",
          key: 7n,
          slope: 11n,
          intake: "intake-key",
          witnesses: [],
          keys: [],
        });
      },
      register: (password) => {
        this.note("box.register");
        if (this.boxFails.register) return Promise.reject(this.boxFails.register);
        need(text(password) && password.length >= 12, "passphrase-too-short");
        const serial = ++this.made;
        const file: CredentialFile = [
          "sv-key-1",
          `voter-key-${serial}`,
          `salt-${serial}`,
          `iv-${serial}`,
          `${secrets.key}-wrapped-${serial}`,
        ];
        this.keys.set(file[1], { file, passphrase: password });
        return Promise.resolve(file);
      },
      unlock: (file, password) => {
        this.note("box.unlock");
        need(list(file) && file[0] === "sv-key-1" && text(file[1]));
        const known = this.keys.get(file[1]);
        need(known && known.passphrase === password && known.file[4] === file[4], "unwrap-failed");
        // The planted value rides on the unlocked key, where the private key would be.
        const opened = { voter: file[1], key: unlockedKey, planted: secrets.key };
        return Promise.resolve(opened);
      },
      tracker: (e, body) =>
        Promise.resolve(new Uint8Array(Buffer.from(trackerOf(e.pin, body), "hex"))),
      statusRequest: (_e, credential) => {
        this.note("box.statusRequest");
        return Promise.resolve([
          credential.voter,
          String(Math.floor(this.now / 1000)),
          `nonce-${this.calls.length}`,
          `status:${credential.voter}`,
        ]);
      },
      prepare: (e, voter, revision, marks) => {
        this.note("box.prepare", { voter, revision, marks: [...marks] });
        if (this.boxFails.prepare) return Promise.reject(this.boxFails.prepare);
        need(marks.length === e.contests.length, "missing-choice");
        const serial = ++this.drafts;
        const contests = marks.map((choice, index) => {
          const choices = e.contests[index]?.choices.length ?? 0;
          need(Number.isInteger(choice) && choice >= 0 && choice < choices, "missing-choice");
          const token = `${secrets.draft}-${serial}-${index}`;
          this.sealed.set(token, this.sealWrong ? (choice + 1) % choices : choice);
          return sealedContest(token);
        });
        const body: CastBody = [voter, String(revision), contests];
        const draft: Draft = {
          body,
          openings: marks.map((_, index) => [
            BigInt(secrets.opening + String(serial * 100 + index)),
          ]),
        };
        return Promise.resolve(draft);
      },
      checkBody: (e, body) => {
        this.note("box.checkBody");
        if (this.boxFails.checkBody) return Promise.reject(this.boxFails.checkBody);
        need(list(body) && list(body[2]) && body[2].length === e.contests.length);
        for (const contest of body[2]) need(this.sealed.has(tokenOf(contest)));
        return Promise.resolve([]);
      },
      challengeDraft: (_e, draft, marks) => {
        this.note("box.challengeDraft", draft.openings);
        for (const [index, contest] of draft.body[2].entries())
          need(this.sealed.get(tokenOf(contest)) === marks[index]);
        return Promise.resolve();
      },
      authorize: (e, credential, body) => {
        this.note("box.authorize");
        if (this.boxFails.authorize) return Promise.reject(this.boxFails.authorize);
        need(credential.voter === body[0]);
        const packet: Envelope = [body, signatureOf(credential.voter, trackerOf(e.pin, body))];
        return Promise.resolve(packet);
      },
      receipt: (e, ticket, expected) => {
        this.note("box.receipt", expected);
        need(isReceipt(ticket));
        const [pin, slot, time, tracker, signature] = ticket;
        number(slot);
        const second = number(time);
        need(
          pin === e.pin &&
            (expected === undefined || expected === tracker) &&
            second >= e.start &&
            second < e.stop,
          "wrong-receipt",
        );
        need(signature === intakeSignature(pin, slot, time, tracker), "invalid-receipt");
        return Promise.resolve(new Uint8Array(Buffer.from(digest(...ticket), "hex")));
      },
    };
  }
  private verifier(): Verifier {
    return {
      signed: (modulus, message, signature) => {
        this.note("verifier.signed", modulus);
        return Promise.resolve(
          text(modulus) && signature === signatureOf(modulus, hex(bytesOf(message))),
        );
      },
      hex,
    };
  }
  private count(): Count {
    return {
      lines,
      recount: async (pin, rows, ticket) => {
        this.note("count.recount", pin);
        const cast: { voter: string; tracker: string; envelope: Envelope }[] = [];
        let config: unknown, closed: unknown, totals: unknown;
        let races: Running["races"] = [];
        const seen: string[] = [];
        for await (const line of rows) {
          const row: unknown = JSON.parse(line);
          need(list(row));
          if (row[0] === "start") {
            config = row[1];
            need(isConfig(config) && config[1] === pin, "election-pin-mismatch");
            races = config[3];
          } else if (row[0] === "cast") {
            const [, envelope, receipt] = row;
            need(config !== undefined && closed === undefined && isEnvelope(envelope));
            need(isReceipt(receipt));
            const tracker = trackerOf(pin, envelope[0]);
            // Each ballot is signed by its voter, and its receipt by the service.
            need(envelope[1] === signatureOf(envelope[0][0], tracker) && receipt[3] === tracker);
            need(receipt[4] === intakeSignature(pin, receipt[1], receipt[2], tracker));
            cast.push({ voter: envelope[0][0], tracker, envelope });
          } else if (row[0] === "close") closed = row[1];
          else if (row[0] === "tally") totals = row[1];
          else need(false);
          if (row[0] !== "close" && row[0] !== "tally") seen.push(JSON.stringify(row));
        }
        need(config !== undefined && closed === digest(...seen));
        const counted = this.totals(races, cast);
        need(JSON.stringify(totals) === JSON.stringify(counted));
        const latest = new Map<string, string>();
        for (const one of cast) latest.set(one.voter, one.tracker);
        let receipt: ReceiptOutcome = "not-requested";
        if (ticket !== undefined) {
          need(isReceipt(ticket) && ticket[0] === pin);
          const found = cast.find((one) => one.tracker === ticket[3]);
          receipt =
            this.disputes.get(ticket[3]) ??
            (found === undefined
              ? "outside-close"
              : latest.get(found.voter) === found.tracker
                ? "counted"
                : "superseded");
        }
        this.note("count.recount done", receipt);
        const summary: RecountSummary = {
          check: "verified-recount",
          receipt,
          totals: counted,
          electionPin: pin,
          close: text(closed) ? closed : "",
          admissions: cast.length,
          turnout: latest.size,
        };
        return summary;
      },
    };
  }
  private vault(): Vault {
    return {
      available: () => this.passkeys,
      has: async (election) => {
        this.note("vault.has");
        await Promise.resolve();
        raise(this.vaultFails.has);
        return this.vaulted.has(election);
      },
      save: async (election, file, passphrase) => {
        this.note("vault.save", election);
        await Promise.resolve();
        raise(this.vaultFails.save);
        this.vaulted.set(election, { file, passphrase });
      },
      forget: async (election) => {
        this.note("vault.forget", election);
        await Promise.resolve();
        raise(this.vaultFails.forget);
        this.vaulted.delete(election);
      },
      unlock: async (election): Promise<Credential> => {
        this.note("vault.unlock", election);
        await Promise.resolve();
        raise(this.vaultFails.unlock);
        const kept = this.vaulted.get(election);
        need(kept, "passkey-missing");
        return this.ports.box.unlock(kept.file, kept.passphrase);
      },
    };
  }
  private read(file: Picked): string {
    const content = this.contents.get(file.id);
    if (content === undefined || content === null) throw Error("unreadable-file");
    return content;
  }
  private async *piecesOf(file: Picked): AsyncGenerator<string, void, void> {
    yield* this.pieces(this.read(file));
  }
  private files(): Files {
    return {
      text: (file) => {
        this.note("files.text", file.name);
        return Promise.resolve().then(() => this.read(file));
      },
      pieces: (file) => {
        this.note("files.pieces", file.name);
        return this.piecesOf(file);
      },
      save: (file) => {
        const name = `${file.kind}-${this.handed.length + 1}.saved`;
        this.note("files.save", file.kind);
        this.handed.push({ file, name });
        return name;
      },
    };
  }
  private history(): History {
    const linked = (address: Address | null): string | null =>
      address === null ? this.here().linked : address.election;
    return {
      offline: this.offline,
      linked: () => this.here().linked,
      mark: () => this.here().mark,
      push: (mark, address) => {
        this.note("history.push", address?.election);
        if (!this.historyUsable) throw Error("history-refused");
        this.entries = [
          ...this.entries.slice(0, this.index + 1),
          { mark, linked: linked(address) },
        ];
        this.index++;
      },
      replace: (mark, address) => {
        this.note("history.replace", address?.election);
        if (!this.historyUsable) throw Error("history-refused");
        this.entries[this.index] = { mark, linked: linked(address) };
      },
      go: async (delta) => {
        this.note("history.go", delta);
        // A tab moves a moment after it is asked to, and then tells the page.
        await Promise.resolve();
        const to = this.index + delta;
        if (delta === 0 || to < 0 || to >= this.entries.length) return;
        this.index = to;
        if (this.tellsLate) this.later();
        else void this.tell();
      },
    };
  }
  private log(): Log {
    return {
      defect: (cause) => {
        this.note("log.defect");
        this.logs.push({ kind: "defect", cause });
      },
      refusal: (cause) => {
        this.note("log.refusal");
        this.logs.push({ kind: "refusal", cause });
      },
    };
  }
}
