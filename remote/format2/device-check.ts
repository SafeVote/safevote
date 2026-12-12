// Two small native adapters for the second-device rehearsal. The private
// tracker query and the witnessed evidence travel over stdin only.
import { execFile, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isFields, type Fields } from "../fields.ts";
import type { Pins } from "./recording.ts";

const executable = fileURLToPath(new URL("../../.lake/build/bin/safevote", import.meta.url));
export const devicePacketLimit: number = 17 * 1024 * 1024 + 44;
const digest = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);

function natural(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw Error("invalid-device-number");
  return value;
}

function fields(text: string, names: readonly string[]): Fields {
  const report: unknown = JSON.parse(text);
  if (
    !isFields(report) ||
    Object.keys(report).length !== names.length ||
    !names.every((key) => Object.hasOwn(report, key))
  )
    throw Error("invalid-device-report");
  return report;
}

interface Terms {
  received: number;
  window: number;
  fetches: number;
}

export interface DeviceReport extends Terms {
  status: "present";
  root: string;
  size: number;
}

export async function verifyDevicePacket(pins: Pins, packet: Uint8Array): Promise<DeviceReport> {
  if (
    !digest(pins.definition) ||
    !digest(pins.election) ||
    !(packet instanceof Uint8Array) ||
    packet.length <= 44 ||
    packet.length > devicePacketLimit
  )
    throw Error("invalid-device-request");
  const output = await new Promise<string>((resolve, reject) => {
    const fail = () => reject(Error("device-verification-failed"));
    const child = execFile(
      executable,
      ["verify-device-inclusion", "test", pins.definition, pins.election],
      { env: {}, encoding: "utf8", timeout: 120000, maxBuffer: 1024 },
      (error, stdout) => (error ? fail() : resolve(stdout)),
    );
    if (!child.stdin) return fail();
    child.stdin.on("error", fail);
    child.stdin.end(Buffer.from(packet));
  });
  const report = fields(output, ["status", "root", "size", "received", "window", "fetches"]);
  if (report["status"] !== "present" || !digest(report["root"]))
    throw Error("invalid-device-report");
  return {
    status: "present",
    root: report["root"],
    size: natural(report["size"]),
    received: natural(report["received"]),
    window: natural(report["window"]),
    fetches: natural(report["fetches"]),
  };
}

interface State {
  high: number;
  used: number;
}

export interface FetchDecision extends State {
  status: "served" | "expired" | "exhausted" | "rollback";
}

// The transaction holds the writer lock across this bounded arithmetic call.
// No election packet or tracker enters this process.
export function decideDeviceFetch(input: Terms & State & { now: number }): FetchDecision {
  const request = Buffer.alloc(48);
  [input.received, input.window, input.fetches, input.high, input.used, input.now].forEach(
    (value, i) => request.writeBigUInt64BE(BigInt(natural(value)), 8 * i),
  );
  const result = spawnSync(executable, ["decide-device-fetch", "test"], {
    env: {},
    input: request,
    encoding: "utf8",
    timeout: 5000,
    maxBuffer: 1024,
  });
  if (result.error || result.status !== 0) throw Error("device-budget-failed");
  const report = fields(result.stdout, ["status", "high", "used"]);
  const status = report["status"];
  if (
    status !== "served" &&
    status !== "expired" &&
    status !== "exhausted" &&
    status !== "rollback"
  )
    throw Error("invalid-device-report");
  return { status, high: natural(report["high"]), used: natural(report["used"]) };
}
