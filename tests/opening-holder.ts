// Each synthetic role generates a fresh row key in its own process. Only public
// outputs cross IPC. The test polynomials are public and provide no key custody.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { verifyAdmissions } from "../clients/typescript/safevote.ts";
import { fixtureKey } from "./sig/composite.ts";
import { fromBigEndian } from "./sig/harness.ts";
import { readinessRow } from "./readiness-vectors.ts";
import { Q } from "./reference/group.ts";
import { encode, type Value } from "./reference/cbor.ts";
import { sha256 } from "./reference/log.ts";
import { fieldsOf, parse } from "./helpers.ts";

type Role = "canvass" | "1" | "2";
type Request =
  | { kind: "public" }
  | { kind: "ceremony-commit" | "ceremony-share"; context: Uint8Array; statement: Value[] }
  | { kind: "bind"; pin: Uint8Array; code: Uint8Array }
  | { kind: "opening"; history: Buffer; root: string; size: number };
interface Holder {
  publicKey: Uint8Array;
  ask(request: Request): Promise<Uint8Array[]>;
  close(): void;
}

export async function openingHolder(role: Role): Promise<Holder> {
  const child = fork(new URL("./opening-holder.ts", import.meta.url), [role], {
    serialization: "advanced",
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  async function ask(request: Request): Promise<Uint8Array[]> {
    const delivered = once(child, "message", { signal: AbortSignal.timeout(30000) });
    child.send(request);
    const messages: unknown[] = await delivered;
    const reply = messages[0];
    if (typeof reply === "string") throw Error(reply);
    assert(Array.isArray(reply) && reply.every((v: unknown) => v instanceof Uint8Array));
    return reply;
  }
  try {
    const [publicKey] = await ask({ kind: "public" });
    assert(publicKey && publicKey.length === 2049);
    return {
      publicKey,
      ask,
      close: () => {
        child.kill();
      },
    };
  } catch (e) {
    child.kill();
    throw e;
  }
}

function bytes(value: Value[]) {
  const encoded = encode({ depth: 16, size: 1 << 20 }, value);
  assert(encoded.ok);
  return encoded.bytes;
}

if (import.meta.main) {
  const arg = process.argv[2];
  assert(arg === "canvass" || arg === "1" || arg === "2");
  const role: Role = arg;
  const key = fixtureKey();
  let pins: { pin: Uint8Array; code: Uint8Array } | undefined;
  let ceremonyScope: Uint8Array | undefined;
  function respond(r: Request): Uint8Array[] {
    switch (r.kind) {
      case "public":
        return [key.pk];
      case "bind":
        assert(!pins && r.pin.length === 32 && r.code.length === 32);
        pins = { pin: r.pin, code: r.code };
        return [];
      case "ceremony-commit":
      case "ceremony-share": {
        assert(
          role !== "canvass" && !pins && r.statement[0] === BigInt(role) && r.context.length === 32,
        );
        ceremonyScope ??= r.context;
        assert.deepEqual(ceremonyScope, r.context);
        const msg = Buffer.concat([
          Buffer.from("sv2/id\0"),
          bytes([r.context, r.kind, 1n, r.statement]),
        ]);
        return [key.sign(msg, Buffer.from("sv2/mldsa65-p384/" + r.kind)).sig];
      }
      case "opening": {
        assert(pins);
        const reply = Buffer.from(
          verifyAdmissions(".lake/build/bin/safevote", "test", pins.pin, pins.code, r.history),
        ).toString();
        if (reply.startsWith("refuse ")) throw Error("unverified-opening-prior");
        const report = fieldsOf(parse(reply));
        if (report["root"] !== r.root || report["size"] !== r.size)
          throw Error("unconfirmed-opening-prior");
        if (!Array.isArray(report["ballots"]) || report["ballots"].length !== 0)
          throw Error("prior-has-ballot");
        if (role !== "canvass") {
          let nonce: bigint;
          do {
            nonce = fromBigEndian(randomBytes(32));
          } while (nonce === 0n || nonce >= Q);
          const i = BigInt(role);
          return readinessRow(pins.code, i, 7n + 3n * i, nonce, key);
        }
        const size = BigInt(r.size);
        const statement = [size, Buffer.from(r.root, "hex")];
        const msg = Buffer.concat([
          Buffer.from("sv2/id\0"),
          bytes([pins.code, "zero-report", 1n, statement]),
        ]);
        const body = bytes([
          ...statement,
          [[0n, key.sign(msg, Buffer.from("sv2/mldsa65-p384/zero-report")).sig]],
        ]);
        return [bytes(["zero-report", 1n, 0n, sha256(msg), sha256(body), [size]]), body];
      }
    }
    throw Error("invalid-rehearsal-request");
  }
  process.on("message", (r: Request) => {
    try {
      process.send?.(respond(r));
    } catch (e) {
      process.send?.(e instanceof Error ? e.message : "role-refused");
    }
  });
}
