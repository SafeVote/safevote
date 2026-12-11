// Signed inputs for the INDEX-03 trials. Generation and checkpoint signing
// happen before measurement. The private signing capabilities stay in the
// supervisor while the generator receives only the four public keys.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCheckpointSigner, signWithCheckpointPorts } from "../remote/format2/checkpoint.ts";
import type { Pins } from "../remote/format2/recording.ts";
import type { CheckpointKeys } from "../remote/format2/setup.ts";
import { createTestSigner } from "../remote/format2/signing.ts";
import { checkpointNames } from "./guarded-rival-fixture.ts";
import { withIndexNote } from "./index-trial-wire.ts";

export type IndexProfile = "last-counts" | "extended" | "reissue";

export interface IndexTrial {
  readonly pins: Pins;
  readonly prior: Buffer;
  readonly history: Buffer;
  readonly divergent: Buffer;
  readonly submission: Buffer;
  readonly overflow: Buffer;
  readonly tracker: string;
  readonly checkpointKeys: CheckpointKeys;
  readonly votingKeyDigest: string;
  readonly canvassKeyDigest: string;
  readonly schedule?: {
    readonly body: Buffer;
    readonly entry: Buffer;
    readonly successor: Buffer;
    readonly locked: Buffer;
    readonly opens: number;
    readonly oldCloses: number;
    readonly closes: number;
  };
}

export async function prepareIndexTrial(profile: IndexProfile): Promise<IndexTrial> {
  const intake = createCheckpointSigner(),
    witness = createCheckpointSigner();
  const voting = createTestSigner("record").publicKey,
    canvass = createTestSigner("record").publicKey;
  const { origin, name } = checkpointNames;
  let signedAt = 1800000007;
  const checkpointKeys: CheckpointKeys = { origin, name, intake, witness, now: () => ++signedAt };
  const scratch = mkdtempSync(join(tmpdir(), "safevote-index-trial-"));
  const dir = join(scratch, "generated");
  try {
    execFileSync(process.execPath, ["tests/generate-views.ts", "--index-trial", profile, dir], {
      input: Buffer.concat([intake.publicKey, witness.publicKey, voting, canvass]),
      stdio: "pipe",
    });
    const read = (file: string) => readFileSync(join(dir, file));
    const digest = (file: string) => {
      const bytes = read(file);
      assert.equal(bytes.length, 32, file);
      return bytes.toString("hex");
    };
    async function signedHistory(kind: "prior" | "history" | "divergent") {
      const time = checkpointKeys.now();
      const note = await signWithCheckpointPorts({
        mode: "test",
        origin,
        text: read(kind + ".checkpoint"),
        intake: { signer: intake, signedAt: time },
        witnesses: [{ name, signer: witness, signedAt: time }],
      });
      return withIndexNote(read(kind + ".sva1"), note);
    }
    const [prior, history, divergent] = await Promise.all([
      signedHistory("prior"),
      signedHistory("history"),
      signedHistory("divergent"),
    ]);
    return {
      pins: { definition: digest("pin.bin"), election: digest("code.bin") },
      prior,
      history,
      divergent,
      submission: read("submission.svb1"),
      overflow: read("overflow.svb1"),
      tracker: digest("tracker.bin"),
      checkpointKeys,
      votingKeyDigest: hash("sha256", voting),
      canvassKeyDigest: hash("sha256", canvass),
      ...(profile === "extended"
        ? {
            schedule: {
              body: read("amendment.bin"),
              entry: read("amendment-entry.bin"),
              successor: read("successor.bin"),
              locked: read("locked.bin"),
              opens: 100,
              oldCloses: 200,
              closes: 220,
            },
          }
        : {}),
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
