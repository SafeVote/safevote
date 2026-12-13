// A browser's ordinary client data is short. Exercise the same Lean reactor
// with a signed 4096-byte client-data field, beyond the hybrid signature width.
import assert from "node:assert/strict";
import { generateKeyPairSync, hash, sign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { electionService } from "../remote/format2/service.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { holderDraft } from "../scripts/dev/holder-draft.ts";
import { platformRp } from "./platform-authenticator.ts";
import { startPlatformSession } from "./platform-session.ts";
import { checkPlatformTally } from "./platform-tally.ts";
import { encode } from "./reference/cbor.ts";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const { x, y } = publicKey.export({ format: "jwk" });
assert(x && y);
const point = Buffer.concat([
  Buffer.of(4),
  Buffer.from(x, "base64url"),
  Buffer.from(y, "base64url"),
]);

type Case = "correct" | "other-tracker" | "other-origin" | "no-uv";

function assertion(tracker: Uint8Array, test: Case) {
  const challenge = test === "other-tracker" ? Buffer.alloc(32) : Buffer.from(tracker);
  const client = JSON.stringify({
    type: "webauthn.get",
    challenge: challenge.toString("base64url"),
    origin: "https://" + (test === "other-origin" ? "other." : "") + platformRp,
    crossOrigin: false,
    padding: "",
  });
  const json = Buffer.from(client.slice(0, -2) + "a".repeat(4096 - client.length) + '"}');
  assert.equal(json.length, 4096);
  const auth = Buffer.concat([
    hash("sha256", platformRp, "buffer"),
    Buffer.of(test === "no-uv" ? 1 : 5, 0, 0, 0, 1),
  ]);
  const der = sign("sha256", Buffer.concat([auth, hash("sha256", json, "buffer")]), privateKey);
  const encoded = encode({ depth: 4, size: 4213 }, [auth, json, der]);
  assert(encoded.ok && encoded.bytes.length > 3405 && encoded.bytes.length <= 4213);
  return encoded.bytes;
}

const draft = holderDraft(readFileSync("build/wasm/draft.wasm"));
const session = await startPlatformSession([...point]);
try {
  const { pin, code, history, handle, credential, operators } = session;
  const pins = { definition: pin.toString("hex"), election: code.toString("hex") };
  const dir = mkdtempSync(join(tmpdir(), "sv-long-assertion-"));
  try {
    const store = await openRecordingStore(join(dir, "poll.sqlite"), pins, history);
    try {
      const service = electionService(store, async (input) => operators.witness(input));
      const change = await service.registrar.replace(
        await service.voter.head(),
        await session.signAmendment(session.statement),
        credential,
      );
      const input = { pin, code, handle, credential, evidence: change.history };
      const shown = await draft.present(input);
      const prepare = (test: Case) =>
        draft.prepare(
          input,
          "yes",
          async (statement, tracker) => {
            assert(tracker && tracker.length === 32);
            assert.deepEqual(hash("sha256", statement, "buffer"), Buffer.from(tracker));
            return assertion(tracker, test);
          },
          shown,
        );
      for (const test of ["other-tracker", "other-origin", "no-uv"] as const) {
        await assert.rejects(prepare(test), { message: "credential.webauthn" });
      }
      const before = await service.voter.head();
      assert.equal(before.size, 8);
      const ballot = await prepare("correct");
      const recorded = await service.voter.cast(before, ballot.submission);
      const tracker = Buffer.from(ballot.tracker);
      assert.equal(recorded.tracker, tracker.toString("hex"));
      const admitted = await service.voter.head();
      const { tally } = await service.operator.finish(admitted, operators, "rehearsal");
      await checkPlatformTally(pin, code, tracker, tally, admitted);
      console.log(
        "Long WebAuthn assertion counted once. Lean refused a different tracker, origin and missing UV.",
      );
    } finally {
      store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
} finally {
  await session.close();
}
