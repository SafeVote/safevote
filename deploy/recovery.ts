// Separate invocations belong to independent custodians. Only the operator
// performing a handoff needs owner access to both databases. Private tokens
// stay in files. The printed digest is public and cannot enter the authority.
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { S3 } from "@aws-sdk/client-s3";
import { B, read, save } from "../remote/shared.ts";
import { s3Archive } from "./aws.ts";
import { configuration, authorityDatabase, database, guarded, writerToken } from "./runtime.ts";
import {
  initializeGate,
  bindingFor,
  challenge,
  attest,
  certify,
  verifyCheckpoint,
  halt,
  settle,
  stagePromotion,
  finishPromotion,
} from "./postgres/recovery.ts";

const { need } = B;
guarded(async () => {
  const [mode, dir, file, other, ...rest] = process.argv.slice(2);
  if (mode === "keygen") {
    const token = randomBytes(32).toString("hex");
    writeFileSync(dir, token + "\n", { mode: 0o600, flag: "wx", flush: true });
    console.log(bindingFor(token));
    return;
  }
  const {
    SV_ELECTION_PIN: pin,
    AWS_REGION: region,
    SV_ARCHIVE_BUCKET: bucket,
    SV_ARCHIVE_OWNER: account,
    SV_RETAIN_UNTIL: retainUntil,
  } = process.env;
  const trust = configuration(dir, pin);
  if (mode === "certify") {
    save(other, await certify(trust, read(file), rest.map(read)));
    return;
  }
  if (mode === "verify") {
    console.log(JSON.stringify(await verifyCheckpoint(trust, read(file), read(other))));
    return;
  }
  need(
    ["init", "challenge", "attest", "halt", "settle", "stage", "finish"].includes(mode),
    "unknown-command",
  );
  const owner = authorityDatabase();
  let target, s3;
  try {
    if (mode === "init") return await initializeGate(owner, pin, writerToken());
    if (mode === "challenge") {
      save(file, await challenge(owner, pin));
      return;
    }
    if (mode === "halt") {
      target = database();
      return await halt(owner, target, pin, file, other);
    }
    if (mode === "finish") {
      target = database();
      console.log(
        JSON.stringify(await finishPromotion({ owner, target, trust, token: writerToken() })),
      );
      return;
    }
    need(
      region && new Date(retainUntil).getTime() > Number(trust[1][4]) * 1000,
      "invalid-retention-window",
    );
    s3 = new S3({
      region,
      maxAttempts: 2,
      requestHandler: {
        connectionTimeout: 5000,
        requestTimeout: 15000,
        throwOnRequestTimeout: true,
      },
    });
    const archive = s3Archive(s3, { bucket, owner: account, pin, retainUntil });
    if (mode === "settle") return await settle(owner, trust, archive);
    const roll = read(join(dir, "roll.json"));
    if (mode === "attest") {
      const [output] = rest;
      need(output, "missing-output");
      save(
        output,
        await attest({ trust, roll, observer: owner, archive, request: read(file) }, other),
      );
      return;
    }
    target = database();
    const roles = { intake: "sv_in", archive: "sv_archive", close: "sv_close" };
    const summary = await stagePromotion({
      owner,
      target,
      trust,
      roll,
      archive,
      roles,
      certificate: read(file),
      token: writerToken(),
    });
    console.log(JSON.stringify(summary));
  } finally {
    await owner.end();
    await target?.end();
    s3?.destroy();
  }
});
