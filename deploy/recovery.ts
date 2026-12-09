// Separate invocations belong to independent custodians. Only the operator
// performing a handoff needs owner access to both databases. Private tokens
// stay in files. The printed digest is public and cannot enter the authority.
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { S3 } from "@aws-sdk/client-s3";
import type { Pool } from "pg";
import { read, save } from "../remote/shared.ts";
import { checkRequest } from "../remote/witness-state.ts";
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
import { need, strings } from "./postgres/wire.ts";

guarded(async () => {
  const [mode, dir, file, other, ...rest] = process.argv.slice(2);
  need(dir, "missing-argument");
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
    need(file && other, "missing-argument");
    save(
      other,
      await certify(
        trust,
        read(file),
        rest.map((part) => read(part)),
      ),
    );
    return;
  }
  if (mode === "verify") {
    need(file && other, "missing-argument");
    console.log(JSON.stringify(await verifyCheckpoint(trust, read(file), read(other))));
    return;
  }
  need(
    mode !== undefined &&
      ["init", "challenge", "attest", "halt", "settle", "stage", "finish"].includes(mode),
    "unknown-command",
  );
  const owner = authorityDatabase();
  let target: Pool | undefined, s3: S3 | undefined;
  try {
    if (mode === "init") return await initializeGate(owner, trust[0], writerToken());
    if (mode === "challenge") {
      need(file, "missing-argument");
      save(file, await challenge(owner, trust[0]));
      return;
    }
    if (mode === "halt") {
      need(file && other, "missing-argument");
      target = database();
      return await halt(owner, target, trust[0], file, other);
    }
    if (mode === "finish") {
      target = database();
      console.log(
        JSON.stringify(await finishPromotion({ owner, target, trust, token: writerToken() })),
      );
      return;
    }
    need(
      region && new Date(retainUntil ?? "").getTime() > Number(trust[1][4]) * 1000,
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
    const roll = strings(read(join(dir, "roll.json")), "invalid-roll");
    need(file, "missing-argument");
    if (mode === "attest") {
      const [output] = rest;
      need(output, "missing-output");
      need(other, "missing-argument");
      const request: unknown = read(file);
      checkRequest(trust[0], request);
      save(output, await attest({ trust, roll, observer: owner, archive, request }, other));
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
