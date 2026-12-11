// Two externally approved cases in a stopped preview rehearsal. Each action
// reopens the recorder or reads the actual files. A real signed amendment
// changes the credential, but only an ordinary later ballot changes revision.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import {
  openPostgresRecordingStore,
  recoverPostgresAcknowledgment,
} from "../../deploy/postgres/format2.ts";
import type { CustodyBinding } from "../../remote/format2/custody-dispatch.ts";
import type { Slot } from "../../remote/format2/persistence.ts";
import { openPrefix, readRetainedSnapshot } from "../../remote/format2/prefix.ts";
import {
  checkReissue,
  proposeReissue,
  verifyHead,
  type Reissued,
} from "../../remote/format2/recording.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import { openRecordingStore, recoverSQLiteAcknowledgment } from "../../remote/format2/store.ts";
import { statement } from "../../remote/sqlite.ts";
import {
  lookupDisplacement,
  readDisplacementUse,
  reviewedCase,
  rehearseDisplacement,
  type ReplacementCase,
} from "../../scripts/rehearse-displacement.ts";
import { frameAdmissions } from "../../tests/amended-fixture.ts";
import { parseDefinitionLines } from "../../tests/definition-fixture.ts";
import { fieldsOf, item, textOf } from "../../tests/helpers.ts";
import { readNote } from "../../tests/reference/log.ts";
import { revisionPackets } from "./revision-rival-runner.ts";
import { trace } from "./trace.ts";

type Pool = Parameters<typeof openPostgresRecordingStore>[0];
function fixture() {
  const fields = parseDefinitionLines(
    execFileSync(process.execPath, ["tests/generate-views.ts", "--displacement-cases"], {
      encoding: "utf8",
      maxBuffer: 2 << 20,
    }),
  );
  assert.equal(fields.length, 41);
  const raw = (i: number) => item(fields, i);
  const { pins, a } = revisionPackets(fields, raw(35));
  const opening = frameAdmissions({
    rules: {
      locked: raw(0),
      head: raw(3),
      lock: raw(7),
      note: raw(30),
      prior: [],
      changes: [],
      entries: fields.slice(9, 17),
      ceremony: fields.slice(19, 25),
    },
    leaves: [[raw(4), raw(28)]],
    replacements: [],
    ballots: [[raw(27), raw(28), [raw(29)]]],
  });
  return { opening, pins, raw, ballot: a.submission };
}

function read<T>(path: string, sql: string): T[] {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return statement<T>(db, sql).all();
  } finally {
    db.close();
  }
}

// Observe the actual independent spend before the primary commits. One
// scenario aborts here, rolling back only the outstanding primary slot.
async function claim(caseId: string, work: () => Promise<void>, gap: boolean, observe: () => void) {
  let reached = false;
  function intercept(this: DatabaseSync, sql: string) {
    const boundary =
      sql === "COMMIT" &&
      this.prepare("SELECT 1 FROM pragma_database_list WHERE name='reservation'").get() &&
      this.prepare(
        "SELECT 1 FROM reservation.displacement WHERE case_id=? AND used IS NOT NULL",
      ).get(caseId);
    this.exec(sql);
    if (boundary) {
      reached = true;
      observe();
      if (gap) throw Error("after-spend");
    } else mock.method(DatabaseSync.prototype, "exec", intercept, { times: 1 });
  }
  mock.method(DatabaseSync.prototype, "exec", intercept, { times: 1 });
  try {
    if (gap) await assert.rejects(work(), /after-spend/);
    else await work();
    assert(reached);
  } finally {
    mock.restoreAll();
  }
}
function numberOf(value: unknown) {
  return Number(textOf(fieldsOf(value)["#bigint"]));
}
const now = () => 199;
const denial = /approval-mismatch|custody-mismatch/;

async function replay(
  dir: string,
  name: string,
  writer: string,
  primary: string | Pool,
  fixtureData: ReturnType<typeof fixture>,
) {
  const states = trace(dir, "displacement-cases", "displacementCases", name);
  const { opening, pins, raw, ballot } = fixtureData;
  const files = {
    primary,
    prefix: join(dir, name + ".prefix"),
    reservation: join(dir, name + ".authority"),
  };
  const start = await verifyHead(pins, opening);
  const initial = openSqliteCustody(files.reservation, pins, { writer, head: start });
  const reservationId = initial.id;
  function open(binding: CustodyBinding, first?: Buffer) {
    return typeof primary === "string"
      ? openRecordingStore(primary, pins, first, now, binding)
      : openPostgresRecordingStore(primary, pins, first, binding);
  }
  try {
    (await openPrefix(files.prefix, pins, opening)).close();
    (await open({ writer, authority: initial }, opening)).close();
  } finally {
    initial.close();
  }
  const cases = new Map<string, ReplacementCase>();
  const results = new Map<string, Reissued>();
  function observe(s: Record<string, unknown>) {
    const rows = read<{
      case_id: string;
      registrar: string;
      reviewer: string;
      used: number | null;
    }>(files.reservation, "SELECT case_id,registrar,reviewer,used FROM displacement ORDER BY id");
    assert.deepEqual(
      rows.map(({ case_id, registrar, reviewer, used }) => ({
        case_id,
        registrar,
        reviewer,
        used,
      })),
      [...cases].map(([id, c]) => {
        const status = fieldsOf(s[id.toLowerCase()])["status"];
        const digest = reviewedCase(c);
        return {
          case_id: c.caseId,
          registrar: digest,
          reviewer: digest,
          used: status === "approved" ? null : 199,
        };
      }),
    );
  }
  async function inspect(s: Record<string, unknown>) {
    if (cases.size) observe(s);
    const authority = openSqliteCustody(files.reservation, pins);
    try {
      const state = authority.snapshot();
      const slots =
        typeof primary === "string"
          ? read<Slot>(
              primary,
              "SELECT position,payload,credential,note FROM slots ORDER BY position",
            )
          : (
              await primary.query<Slot>(
                "SELECT position,payload,credential,note FROM sv_format2.slots ORDER BY position",
              )
            ).rows;
      assert.equal(slots.filter((slot) => slot.note).length, numberOf(s["head"]));
      let pending: ReplacementCase["pending"] | null = null;
      let installed = 0;
      for (const [id, c] of cases) {
        const status = fieldsOf(s[id.toLowerCase()])["status"];
        if (status === "approved") continue;
        if (status !== "acknowledged") pending = c.pending;
        if (status === "gap") continue;
        const slot = slots.find((row) => row.position === c.pending.position);
        assert(slot);
        assert(
          c.pending.payload.equals(slot.payload) && c.pending.credential.equals(slot.credential),
        );
        assert.equal(!!slot.note, status === "acknowledged" || status === "committed");
        installed++;
      }
      assert.equal(slots.length, installed + numberOf(s["revision"]) - 1);
      assert.deepEqual(state.pending, pending);
      assert.equal(
        state.head.size,
        start.size + numberOf(s["head"]) - Number(!!state.winner && !!pending),
      );
    } finally {
      authority.close();
    }
  }
  let racingRefusal: Promise<void> | undefined;
  for (const s of states) {
    const event = s["event"];
    const id = textOf(s["caller"]);
    if (event === "review") {
      const model = fieldsOf(s[id.toLowerCase()]);
      const before = await readRetainedSnapshot(files.prefix, pins);
      assert.equal(before.size, start.size + numberOf(model["head"]));
      const x = model["packet"] === "X";
      const credential = raw(x ? 5 : 36);
      const payload = raw(x ? 26 : before.size === start.size ? 37 : 39);
      const { handle, oldCredential, newCredential } = await proposeReissue(
        pins,
        before.history,
        payload,
        credential,
      );
      const c: ReplacementCase = {
        writer,
        reservationId,
        pins,
        caseId: hash("sha256", id),
        head: { size: before.size, root: before.root },
        handle,
        oldCredential,
        newCredential,
        pending: { position: before.size, payload, credential },
        revision: numberOf(model["revision"]),
        sources: [opening, before.history],
        expires: 200,
      };
      const digest = reviewedCase(c);
      const approve = { finding: "displaced", registrar: digest, reviewer: digest };
      await rehearseDisplacement(files, c, { approve }, now);
      cases.set(id, c);
    } else if (event === "init" || event === "restart" || event === "install") {
      // All handles are reopened. A successful reserve also installs its
      // primary slot, which we compare here against the next model cut.
    } else if (event === "commit" || event === "acknowledge" || event === "later") {
      const authority = openSqliteCustody(files.reservation, pins);
      const prefix = await openPrefix(files.prefix, pins);
      try {
        const binding = { writer, authority };
        if (event === "acknowledge") {
          const recover =
            typeof primary === "string"
              ? recoverSQLiteAcknowledgment.bind(null, primary)
              : recoverPostgresAcknowledgment.bind(null, primary);
          await recover(pins, binding, prefix, authority.snapshot());
        } else {
          const before = await prefix.read();
          const interrupted: CustodyBinding = {
            writer,
            authority: {
              ...authority,
              change(prior, action) {
                if (action.kind === "acknowledge") throw Error("lost-ack");
                return authority.change(prior, action);
              },
            },
          };
          const store = withRetention(
            await open(event === "commit" ? interrupted : binding),
            pins,
            prefix,
          );
          try {
            const note = raw(
              event === "later" ? 6 : id === "A" ? 35 : before.size === start.size ? 38 : 40,
            );
            const witness = async (text: Buffer) => {
              assert.deepEqual(text, Buffer.from(readNote(note).text));
              return note;
            };
            if (event === "later") await store.record(before, ballot, witness);
            else {
              const c = cases.get(id);
              assert(c);
              results.set(
                id,
                await checkReissue(
                  pins,
                  before.history,
                  c.pending.payload,
                  c.pending.credential,
                  note,
                ),
              );
              await assert.rejects(store.resume(witness), /lost-ack/);
            }
          } finally {
            store.close();
          }
        }
      } finally {
        prefix.close();
        authority.close();
      }
    } else {
      const c = cases.get(id);
      assert(c);
      const reserve = () => rehearseDisplacement(files, c, "reserve", now);
      if (event === "reserve") {
        await claim(c.caseId, reserve, name === "missingPrimaryTest", () => {
          observe(s);
          assert.equal(readDisplacementUse(files.reservation, c).approvalDigest, reviewedCase(c));
          // Start the rival after the independent COMMIT, while the winning
          // writer still holds its primary transaction. The first guard
          // checks the pending authority synchronously, before taking a lock.
          if (name === "competingTest") {
            const rival = cases.get("A");
            assert(rival && id === "B");
            racingRefusal = assert.rejects(
              rehearseDisplacement(files, rival, "reserve", now),
              /custody-mismatch/,
            );
          }
        });
      } else if (event === "return") {
        assert.deepEqual(await lookupDisplacement(files, c), results.get(id));
      } else {
        assert.equal(event, "refused");
        const lookup = (name === "beforeAckTest" && id === "A") || name === "sameBytesTest";
        if (racingRefusal) {
          assert.equal(id, "A");
          await racingRefusal;
          racingRefusal = undefined;
        } else await assert.rejects(lookup ? lookupDisplacement(files, c) : reserve(), denial);
      }
    }
    // The primary slot is checked at install, or after a gap on restart.
    if ([s["a"], s["b"]].some((v) => fieldsOf(v)["status"] === "claimed")) observe(s);
    else await inspect(s);
  }
  assert.equal(racingRefusal, undefined);
  for (const [id, c] of cases) {
    const expected = results.get(id);
    if (expected) assert.deepEqual(await lookupDisplacement(files, c), expected);
    else await assert.rejects(lookupDisplacement(files, c), denial);
  }
  return states.length;
}

export async function replayDisplacementCases(
  pg?: (writer: string) => Promise<Pool>,
): Promise<void> {
  const data = fixture();
  const dir = mkdtempSync(join(tmpdir(), "sv-displacement-cases-"));
  try {
    let count = 0;
    const tests = [
      "competingTest",
      "missingPrimaryTest",
      "beforeAckTest",
      "sameBytesTest",
      "sameRevisionTest",
      "nextRevisionTest",
    ];
    for (const [i, name] of tests.entries()) {
      const writer = "sv_case_" + i;
      const primary = pg ? await pg(writer) : join(dir, name + ".sqlite");
      try {
        count += await replay(dir, name, writer, primary, data);
      } finally {
        if (typeof primary !== "string") await primary.end();
      }
    }
    console.log(
      (pg ? "PostgreSQL" : "SQLite") +
        " matched " +
        tests.length +
        " preview displacement traces (" +
        count +
        " states).",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) await replayDisplacementCases();
