// One synthetic contest. Lean supplies the presentation and checks all
// cryptographic evidence. The host retains pins, signed retries and receipts.
import { createBallotClient, type BallotInput } from "./ballot.ts";
import { confirmedTracker, type Pending } from "../../ui/format2-voter/pending.ts";
import type { RuleList } from "../../ui/draft/rules.ts";
import { readPresentation } from "../../ui/draft/session.ts";
import { presentDraft } from "../../wasm/draft-worker.ts";

declare const SV_DRAFT_CORE: string,
  SV_PUBLIC_CORE: string,
  SV_DRAFT_THREAD: string,
  SV_PUBLIC_THREAD: string;
export class CheckFailed extends Error {
  override name = "CheckFailed";
}
export interface Election {
  pin: string;
  code: string;
  title: string;
  contests: [[string, string[]]];
  rules: RuleList;
}
export interface Receipt {
  tracker: string;
  revision: number;
}
type Bytes = Uint8Array<ArrayBuffer>;
export interface Evidence {
  record: Bytes;
  changed: Bytes;
  totals: number[];
  rejection: string;
}
type Head = { size: number; root: string };
type Request = (name: string, body: unknown) => Promise<unknown>;
type Fields = Record<string, unknown>;
function check(ok: unknown, code = "reply-shape"): asserts ok {
  if (!ok) throw new CheckFailed(code);
}
function fields(x: unknown): asserts x is Fields {
  check(typeof x === "object" && x !== null && !Array.isArray(x));
}
function digest(x: unknown) {
  check(typeof x === "string" && /^[a-f0-9]{64}$/.test(x));
  return x;
}
function unhex(x: string) {
  return Uint8Array.from({ length: 32 }, (_, i) => parseInt(x.slice(i * 2, i * 2 + 2), 16));
}
function base64(bytes: Uint8Array) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
function decode(x: unknown, max = 16 * 1024 * 1024) {
  check(typeof x === "string" && x.length > 0 && x.length <= 4 * Math.ceil(max / 3));
  let raw: string;
  try {
    raw = atob(x);
  } catch {
    throw new CheckFailed("reply-shape");
  }
  check(raw.length <= max && btoa(raw) === x);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
async function verify<T>(work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Error && error.name === "Error") throw new CheckFailed(error.message);
    throw error;
  }
}

export function createJourney(request: Request) {
  const draft = decode(SV_DRAFT_CORE);
  const client = createBallotClient({
    draft,
    publicCore: decode(SV_PUBLIC_CORE),
    draftThread: SV_DRAFT_THREAD,
    publicThread: SV_PUBLIC_THREAD,
  });
  async function enroll(reply: Fields, pin: string, code: string, prior?: BallotInput) {
    const view = reply["view"],
      voter = reply["voter"];
    fields(view);
    fields(voter);
    const input = {
      pin: unhex(pin),
      code: unhex(code),
      evidence: decode(view["history"]),
      handle: decode(voter["handle"], 32),
      credential: decode(voter["credential"], 1048576),
    };
    check(input.handle.length === 32);
    let presentation: Uint8Array;
    if (prior) {
      check(base64(prior.handle) === base64(input.handle), "election-mismatch");
      presentation = await verify(() =>
        client.checkReissue({
          ...prior,
          nextEvidence: input.evidence,
          replacement: input.credential,
        }),
      );
    } else {
      const shown = await verify(() => presentDraft(draft, SV_DRAFT_THREAD, input));
      if (!shown.ok) throw new CheckFailed(shown.error);
      presentation = shown.presentation;
    }
    const { ballot, size, root } = await verify(async () =>
      readPresentation(presentation, { definition: pin, election: code }),
    );
    const [contest] = ballot.contests;
    // This rehearsal supports exactly the west style in TestDefinition.
    // Its display order is the reverse of the canonical tally columns.
    check(
      size === view["size"] &&
        root === view["root"] &&
        ballot.styleId === "west" &&
        ballot.revision === (prior ? "2" : "1") &&
        ballot.contests.length === 1 &&
        contest?.id === "city" &&
        contest.votesAllowed === 1 &&
        contest.options.length === 2 &&
        contest.options[0]?.id === "no" &&
        contest.options[1]?.id === "yes",
      "election-mismatch",
    );
    const election: Election = {
      pin,
      code,
      title: ballot.title,
      rules: ballot.rules,
      contests: [[contest.title, contest.options.map((o) => o.title)]],
    };
    return { input, presentation, head: { size, root }, election, reissued: prior !== undefined };
  }
  type Enrollment = Awaited<ReturnType<typeof enroll>>;
  type Saved = { receipt: Receipt; position: number; mark: number };
  let current: { enrollment: Enrollment; head: Head; saved: Saved[] } | undefined;
  let pending: (Pending & { mark: number }) | undefined;
  return {
    pending: (): number | undefined => pending?.mark,
    async start(): Promise<Election> {
      const reply = await request("start", {});
      fields(reply);
      const pins = reply["pins"];
      fields(pins);
      const enrollment = await enroll(reply, digest(pins["definition"]), digest(pins["election"]));
      current = { enrollment, head: enrollment.head, saved: [] };
      pending = undefined;
      return enrollment.election;
    },
    async cast(mark: number): Promise<Receipt> {
      check(
        current &&
          current.enrollment.election.rules.known &&
          current.saved.length < 2 &&
          [0, 1, 2].includes(mark) &&
          (!pending || pending.mark === mark),
      );
      const run = current;
      const revision = run.saved.length + 1;
      const { pin: definition, code } = run.enrollment.election;
      if (revision === 2 && !run.enrollment.reissued) {
        const reply = await request("replace", { definition, head: run.head });
        fields(reply);
        const next = await enroll(reply, definition, code, run.enrollment.input);
        check(
          JSON.stringify(next.election) === JSON.stringify(run.enrollment.election),
          "election-mismatch",
        );
        run.enrollment = next;
        run.head = next.head;
      }
      const input = run.enrollment.input;
      if (!pending) {
        const prepared = await verify(() =>
          client.prepare(
            input,
            mark === 2 ? null : mark === 0 ? "no" : "yes",
            async (bytes) => {
              const signed = await request("sign", {
                definition,
                revision,
                message: base64(bytes),
              });
              fields(signed);
              return decode(signed["signature"], 3405);
            },
            run.enrollment.presentation,
          ),
        );
        pending = { ...prepared, mark, head: { ...run.head } };
      }
      const item = pending;
      const reply = await request("cast", {
        definition,
        head: { ...item.head },
        submission: base64(item.submission),
      });
      fields(reply);
      const evidence = decode(reply["history"]);
      const { pin, code: election } = input;
      const recorded = await verify(() =>
        client.checkPending({ pin, code: election, evidence }, item, { source: "cast", revision }),
      );
      const tracker = confirmedTracker(item, recorded);
      check(tracker !== undefined, "receipt-position");
      const receipt = { tracker, revision };
      run.saved.push({ receipt, position: recorded.position, mark });
      run.head = { size: recorded.size, root: recorded.root };
      pending = undefined;
      return receipt;
    },
    async finish(): Promise<Evidence> {
      check(current && current.saved.length === 2);
      const { enrollment, head, saved } = current;
      const reply = await request("finish", { definition: enrollment.election.pin, head });
      fields(reply);
      const record = decode(reply["tally"]);
      const { pin, code } = enrollment.input;
      const report = await verify(() => client.verifyDisposition({ pin, code, evidence: record }));
      // The rehearsal also checks that both witnessed positions survived the close.
      // Each saved receipt's count status comes directly from its Lean lookup.
      for (const [index, ballot] of saved.entries()) {
        const result = await verify(() =>
          client.verifyReceiptLookup({ pin, code, evidence: record }, ballot.receipt),
        );
        check(
          result.root === report.root &&
            result.size === report.size &&
            result.status === (index === 0 ? "excluded" : "counted"),
          "recount-mismatch",
        );
      }
      const [contest] = report.contests;
      const group = contest?.groups[0];
      check(
        report.counted === 1 &&
          report.ballots.length === 2 &&
          report.ballots.every((row, i) => {
            const s = saved[i];
            return (
              s &&
              row.tracker === s.receipt.tracker &&
              row.position === s.position &&
              row.revision === s.receipt.revision
            );
          }) &&
          report.contests.length === 1 &&
          contest?.id === "city" &&
          contest.groups.length === 1 &&
          group?.ballots === 1 &&
          group.totals.length === 2,
        "recount-mismatch",
      );
      const [yes, no] = group.totals;
      check(yes !== undefined && no !== undefined);
      const totals = [no, yes, 1 - yes - no];
      check(
        totals.every((n, i) => n === Number(i === saved[1]?.mark)),
        "recount-mismatch",
      );
      // Change exactly one byte in the final signed count body. Only the
      // expected digest failure qualifies as a successful negative control.
      const changed = record.slice();
      changed[changed.length - 1] = (changed.at(-1) ?? 0) ^ 1;
      try {
        await client.verifyTally({ pin, code, evidence: changed });
      } catch (error) {
        check(error instanceof Error && error.message === "row.body-digest", "control-mismatch");
        return { record, changed, totals, rejection: error.message };
      }
      throw new CheckFailed("control-accepted");
    },
  };
}
