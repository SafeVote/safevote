// Local, independently checkpointed witness for the Format 2 test signature profile.
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  prepareCheckpointPorts,
  type CheckpointSigner,
} from "../remote/format2/checkpoint-ports.ts";
import {
  privateFile,
  sameAnchor,
  type CountSignerCheckpoint,
  type SignerAnchor,
} from "../remote/format2/count-signer-checkpoint.ts";
import { statement } from "../remote/sqlite.ts";

const execute = promisify(execFile);
const executable = fileURLToPath(new URL("../.lake/build/bin/safevote-tiled-log", import.meta.url));
const application = 0x53565457; // SVTW
const schema = `CREATE TABLE head (
  id INTEGER PRIMARY KEY CHECK(id=1), identity TEXT NOT NULL, revision INTEGER NOT NULL,
  prior_size INTEGER NOT NULL, size INTEGER NOT NULL, text BLOB, intake_time INTEGER, intake BLOB, proof BLOB, witness_time INTEGER, witness BLOB
) STRICT`;

export interface WitnessProposal {
  readonly text: Uint8Array;
  readonly intakeTime: number;
  readonly intakeSignature: Uint8Array;
  readonly proof: readonly Uint8Array[];
}

export interface WitnessRoster {
  readonly origin: string;
  readonly intakeKey: Uint8Array;
  readonly name: string;
  readonly signer: CheckpointSigner;
  readonly now: () => number;
}

export interface CheckpointWitness {
  lastSize(): number;
  /** Return the retained note or complete its exact pending signature after restart. */
  resume(): Promise<Buffer | undefined>;
  cosign(proposal: WitnessProposal): Promise<Buffer>;
  close(): void;
}

interface Row {
  identity: string;
  revision: number;
  prior_size: number;
  size: number;
  text: Uint8Array | null;
  intake_time: number | null;
  intake: Uint8Array | null;
  proof: Uint8Array | null;
  witness_time: number | null;
  witness: Uint8Array | null;
}

function requireState(ok: unknown): asserts ok {
  if (!ok) throw Error("witness-state-mismatch");
}

function safeCount(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
}

function copy(value: Uint8Array, min: number, max = min): Buffer {
  if (!(value instanceof Uint8Array) || value.length < min || value.length > max)
    throw Error("invalid-witness-proposal");
  return Buffer.from(value);
}

async function checkExtension(prior: Uint8Array | null, next: Buffer, proof: readonly Buffer[]) {
  const args = [
    "check-extension",
    prior ? Buffer.from(prior).toString("hex") : "-",
    next.toString("hex"),
    ...proof.map((hash) => hash.toString("hex")),
  ];
  // The bounded arguments contain public checkpoints and hashes only.
  const { stdout } = await execute(executable, args, {
    env: {},
    timeout: 30000,
    maxBuffer: 4096,
  }).catch((err: unknown) => {
    if (
      err instanceof Error &&
      "code" in err &&
      err.code === 1 &&
      "stdout" in err &&
      typeof err.stdout === "string"
    ) {
      const reason = /^refuse ([a-z.0-9-]{1,80})\n$/.exec(err.stdout)?.[1];
      if (reason) throw Error(reason);
    }
    throw Error("verifier-failure");
  });
  const digits = /^ok (0|[1-9][0-9]{0,15})\n$/.exec(stdout)?.[1];
  const size = Number(digits);
  if (!safeCount(size)) throw Error("verifier-failure");
  return size;
}

/** The caller independently retains the monotone anchor and the origin's roster.
 * The SQLite file holds only the most recently authorized checkpoint. A grant is
 * committed before key dispatch and a verified signature is committed before release. */
export function openCheckpointWitness(
  path: string,
  anchor: CountSignerCheckpoint,
  roster: WitnessRoster,
  create = false,
): CheckpointWitness {
  const { origin, name } = roster;
  const now = roster.now.bind(roster);
  const signer = {
    publicKey: copy(roster.signer.publicKey, 2049),
    sign: roster.signer.sign.bind(roster.signer),
  };
  const intake: CheckpointSigner = {
    publicKey: copy(roster.intakeKey, 2049),
    sign: () => Promise.reject(Error("intake-is-verification-only")),
  };
  const scope = [
    "SafeVote/tiled-witness/test/1",
    origin,
    Buffer.from(intake.publicKey).toString("hex"),
    name,
    signer.publicKey.toString("hex"),
  ];
  if (create) requireState(anchor.snapshot() === null);
  const { db, atomic } = privateFile(path, create, application, schema);
  try {
    const query = statement<Row>(
      db,
      `SELECT * FROM head WHERE id=1 AND revision >= 0
      AND length(identity)=64 AND (text IS NULL OR length(text) BETWEEN 1 AND 318)
      AND (intake IS NULL OR length(intake)=3405) AND (proof IS NULL OR length(proof)<=2016) AND (witness IS NULL OR length(witness)=3405)`,
    );
    const write = db.prepare("INSERT OR REPLACE INTO head VALUES (1,?,?,?,?,?,?,?,?,?,?)");
    const pin = (row: Row): SignerAnchor => {
      const {
        identity,
        revision,
        text,
        intake_time,
        intake: logSignature,
        proof,
        witness_time,
        witness,
      } = row;
      requireState(
        /^[0-9a-f]{64}$/.test(identity) &&
          Number.isSafeInteger(revision) &&
          safeCount(row.prior_size) &&
          safeCount(row.size) &&
          row.prior_size <= row.size,
      );
      if (revision === 0)
        requireState(
          row.size === 0 &&
            text === null &&
            intake_time === null &&
            logSignature === null &&
            proof === null &&
            witness_time === null &&
            witness === null,
        );
      else
        requireState(
          text &&
            safeCount(intake_time) &&
            logSignature &&
            proof !== null &&
            proof.length % 32 === 0 &&
            safeCount(witness_time) &&
            (revision % 2 === 0) === (witness !== null),
        );
      const hash = createHash("sha256").update(
        JSON.stringify([
          scope,
          identity,
          revision,
          row.prior_size,
          row.size,
          intake_time,
          witness_time,
          text?.length,
          proof?.length,
        ]),
      );
      for (const field of [text, logSignature, proof, witness]) if (field) hash.update(field);
      return { identity, revision, digest: hash.digest("hex") };
    };
    const current = () => {
      const row = query.get();
      requireState(row && sameAnchor(pin(row), anchor.snapshot()));
      return row;
    };
    const save = (before: SignerAnchor | null, row: Row) => {
      const after = pin(row);
      write.run(
        row.identity,
        row.revision,
        row.prior_size,
        row.size,
        row.text,
        row.intake_time,
        row.intake,
        row.proof,
        row.witness_time,
        row.witness,
      );
      anchor.change(before, after);
      return current();
    };
    if (create)
      atomic(() =>
        save(null, {
          identity: randomBytes(32).toString("hex"),
          revision: 0,
          prior_size: 0,
          size: 0,
          text: null,
          intake_time: null,
          intake: null,
          proof: null,
          witness_time: null,
          witness: null,
        }),
      );
    atomic(current);
    const handle: CheckpointWitness = {
      lastSize() {
        const row = atomic(current);
        return row.witness === null ? row.prior_size : row.size;
      },
      async resume() {
        const row = atomic(current);
        if (row.revision === 0) return undefined;
        requireState(row.text && row.intake && row.intake_time !== null);
        return handle.cosign({
          text: row.text,
          intakeSignature: row.intake,
          intakeTime: row.intake_time,
          proof: [],
        });
      },
      async cosign(proposal: WitnessProposal): Promise<Buffer> {
        const text = copy(proposal.text, 1, 318);
        const logSignature = copy(proposal.intakeSignature, 3405);
        const { intakeTime } = proposal;
        if (!safeCount(intakeTime) || !Array.isArray(proposal.proof) || proposal.proof.length > 63)
          throw Error("invalid-witness-proposal");
        const proof = proposal.proof.map((hash: Uint8Array) => copy(hash, 32));
        const proofBytes = Buffer.concat(proof);
        const prior = atomic(current);
        const repeated = prior.text !== null && text.equals(prior.text);
        let size = prior.size;
        if (repeated) {
          requireState(
            prior.intake &&
              prior.intake_time === intakeTime &&
              logSignature.equals(prior.intake) &&
              prior.proof &&
              (proofBytes.length === 0 || proofBytes.equals(prior.proof)),
          );
        } else {
          if (prior.text && prior.witness === null) throw Error("witness-signature-pending");
          size = await checkExtension(prior.text, text, proof);
        }
        const signedAt = repeated ? prior.witness_time : now();
        requireState(safeCount(signedAt));
        const plan = await prepareCheckpointPorts({
          mode: "test",
          origin,
          text,
          intake: { signer: intake, signedAt: intakeTime },
          witnesses: [{ signer, name, signedAt }],
        });
        await plan.verify(0, logSignature);
        const existing = atomic(() => {
          const latest = current();
          requireState(sameAnchor(pin(prior), pin(latest)));
          if (repeated) return latest;
          return save(pin(latest), {
            ...latest,
            revision: latest.revision + 1,
            prior_size: latest.size,
            size,
            text,
            intake_time: intakeTime,
            intake: logSignature,
            proof: proofBytes,
            witness_time: signedAt,
            witness: null,
          });
        });
        if (existing.witness) {
          const note = await plan.finish([logSignature, existing.witness]);
          atomic(() => requireState(sameAnchor(pin(existing), pin(current()))));
          return note;
        }
        const signature = await plan.sign(1);
        const note = await plan.finish([logSignature, signature]);
        atomic(() => {
          const pending = current();
          requireState(sameAnchor(pin(pending), pin(existing)));
          save(pin(pending), { ...pending, revision: pending.revision + 1, witness: signature });
        });
        return note;
      },
      close: () => db.close(),
    };
    return handle;
  } catch (error) {
    db.close();
    throw error;
  }
}
