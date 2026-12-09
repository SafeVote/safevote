// Run as an independent one-shot task. A scheduler may rerun a bounded
// batch safely. No network listener, no intake login and no trustee secrets.
import { KMS } from "@aws-sdk/client-kms";
import { S3 } from "@aws-sdk/client-s3";
import { createPublicKey } from "node:crypto";
import { join } from "node:path";
import type { Pool } from "pg";
import { read, save } from "../remote/shared.ts";
import { bindingFor, writerGate } from "./postgres/recovery.ts";
import { authorityDatabase, writerToken, configuration, database, guarded } from "./runtime.ts";
import { kmsIntakeSigner, s3Archive } from "./aws.ts";
import { drainArchive, provision, freeze, recoverBoard } from "./postgres/intake.ts";
import { need, strings } from "./postgres/wire.ts";

const client = (
  region: string,
): { region: string; requestHandler: object; maxAttempts: number } => ({
  region,
  requestHandler: { connectionTimeout: 5000, requestTimeout: 15000, throwOnRequestTimeout: true },
  maxAttempts: 2,
});

guarded(async () => {
  const [mode, dir, output, checkpoint] = process.argv.slice(2);
  const {
    AWS_REGION: region,
    SV_KEY_ARN: keyArn,
    SV_ARCHIVE_BUCKET: bucket,
    SV_ARCHIVE_OWNER: owner,
    SV_RETAIN_UNTIL: retainUntil,
    SV_ELECTION_PIN: pin,
  } = process.env;
  if (mode === "announcement") {
    // dir is the independently agreed epoch in this public-key-only mode.
    need(
      dir !== undefined && /^[0-9a-f]{64}$/.test(dir) && keyArn && region,
      "invalid-key-configuration",
    );
    need(output, "missing-output");
    const kms = new KMS(client(region));
    try {
      const response = await kms.getPublicKey({ KeyId: keyArn });
      need(response.PublicKey, "wrong-signing-key");
      const key = createPublicKey({
        key: Buffer.from(response.PublicKey),
        format: "der",
        type: "spki",
      });
      const { n } = key.export({ format: "jwk" });
      need(n, "wrong-signing-key");
      const modulus = Buffer.from(n, "base64url").toString("hex");
      await kmsIntakeSigner(kms, keyArn, modulus);
      save(output, { role: "intake", i: 1, epoch: dir, modulus });
    } finally {
      kms.destroy();
    }
    return;
  }
  need(
    mode !== undefined && ["provision", "drain", "freeze", "recover"].includes(mode),
    "unknown-command",
  );
  need(dir, "missing-argument");
  const trust = configuration(dir, pin);
  const roll = (): string[] => strings(read(join(dir, "roll.json")), "invalid-roll");
  if (mode === "provision") {
    const owned = database();
    try {
      await provision(
        owned,
        trust,
        roll(),
        {
          intake: "sv_in",
          archive: "sv_archive",
          close: "sv_close",
        },
        bindingFor(writerToken()),
      );
    } finally {
      await owned.end();
    }
    return;
  }
  const pool = mode === "recover" ? null : database();
  let kms: KMS | undefined, s3: S3 | undefined, authority: Pool | undefined;
  try {
    need(
      region && new Date(retainUntil ?? "").getTime() > Number(trust[1][4]) * 1000,
      "invalid-retention-window",
    );
    s3 = new S3(client(region));
    const archive = s3Archive(s3, { bucket, owner, pin, retainUntil });
    if (!pool) {
      need(checkpoint && output, "missing-recovery-input");
      const summary = await recoverBoard(trust, roll(), read(checkpoint), archive, output);
      console.log(JSON.stringify(summary));
      return;
    }
    authority = authorityDatabase();
    const gate = writerGate(authority, trust[0], writerToken());
    if (mode === "freeze") {
      need(output, "missing-output");
      const summary = await freeze(pool, trust, roll(), archive, output, gate);
      console.log(JSON.stringify(summary));
      return;
    }
    kms = new KMS(client(region));
    const sign = await kmsIntakeSigner(kms, keyArn, trust[1][8]);
    const ac = new AbortController();
    process.once("SIGTERM", () => ac.abort());
    console.log(
      JSON.stringify(
        await drainArchive({ worker: pool, gate, trust, archive, sign, signal: ac.signal }),
      ),
    );
  } finally {
    await authority?.end();
    await pool?.end();
    kms?.destroy();
    s3?.destroy();
  }
});
