// Run as an independent one-shot task. A scheduler may rerun a bounded
// batch safely. No network listener, no intake login and no trustee secrets.
import { KMS } from "@aws-sdk/client-kms";
import { S3 } from "@aws-sdk/client-s3";
import { createPublicKey } from "node:crypto";
import { join } from "node:path";
import { read, save, B } from "../remote/shared.ts";
import { bindingFor, writerGate } from "./postgres/recovery.ts";
import { authorityDatabase, writerToken, configuration, database, guarded } from "./runtime.ts";
import { kmsIntakeSigner, s3Archive } from "./aws.ts";
import { drainArchive, provision, freeze, recoverBoard } from "./postgres/intake.ts";
const { need } = B;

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
  const settings = {
    region,
    requestHandler: { connectionTimeout: 5000, requestTimeout: 15000, throwOnRequestTimeout: true },
    maxAttempts: 2,
  };
  if (mode === "announcement") {
    // dir is the independently agreed epoch in this public-key-only mode.
    need(/^[0-9a-f]{64}$/.test(dir) && keyArn && region, "invalid-key-configuration");
    const kms = new KMS(settings);
    try {
      const response = await kms.getPublicKey({ KeyId: keyArn });
      const key = createPublicKey({
        key: Buffer.from(response.PublicKey),
        format: "der",
        type: "spki",
      });
      const modulus = Buffer.from(key.export({ format: "jwk" }).n, "base64url").toString("hex");
      await kmsIntakeSigner(kms, keyArn, modulus);
      save(output, { role: "intake", i: 1, epoch: dir, modulus });
    } finally {
      kms.destroy();
    }
    return;
  }
  need(["provision", "drain", "freeze", "recover"].includes(mode), "unknown-command");
  const trust = configuration(dir, pin),
    pool = mode === "recover" ? null : database();
  let kms, s3, authority;
  try {
    if (mode === "provision") {
      await provision(
        pool,
        trust,
        read(join(dir, "roll.json")),
        {
          intake: "sv_in",
          archive: "sv_archive",
          close: "sv_close",
        },
        bindingFor(writerToken()),
      );
      return;
    }
    need(
      region && new Date(retainUntil).getTime() > Number(trust[1][4]) * 1000,
      "invalid-retention-window",
    );
    s3 = new S3(settings);
    const archive = s3Archive(s3, { bucket, owner, pin, retainUntil });
    if (mode === "recover") {
      need(checkpoint && output, "missing-recovery-input");
      const summary = await recoverBoard(
        trust,
        read(join(dir, "roll.json")),
        read(checkpoint),
        archive,
        output,
      );
      console.log(JSON.stringify(summary));
      return;
    }
    authority = authorityDatabase();
    const gate = writerGate(authority, pin, writerToken());
    if (mode === "freeze") {
      const summary = await freeze(
        pool,
        trust,
        read(join(dir, "roll.json")),
        archive,
        output,
        gate,
      );
      console.log(JSON.stringify(summary));
      return;
    }
    kms = new KMS(settings);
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
