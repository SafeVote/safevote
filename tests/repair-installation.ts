// Reviewed inputs for three compatible local poll releases. A different
// concurrency limit affects admission pressure without changing election rules.
import { chmodSync, lstatSync, readdirSync, rmSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Pins } from "../remote/format2/recording.ts";
import {
  installRelease,
  openRepairInstallations,
  releaseDigest,
  type RepairSelector,
} from "../scripts/dev/repair-installation.ts";

export interface RepairInstallation extends RepairSelector {
  baseline: string;
  rollback: string;
  forward: string;
}

export async function repairInstallation(folder: string, pins: Pins): Promise<RepairInstallation> {
  const registry = join(folder, "releases");
  const runtime = {
    verifier: fileURLToPath(new URL("../.lake/build/bin/safevote", import.meta.url)),
    schema: fileURLToPath(new URL("../remote/format2/store.ts", import.meta.url)),
  };
  let fresh = true;
  try {
    await mkdir(registry, { mode: 0o700 });
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "EEXIST") throw error;
    fresh = false;
  }
  const selector = openRepairInstallations(registry, runtime);
  const install = (maxActive: number) => {
    const config = { pins, maxActive };
    const digest = releaseDigest(runtime, config);
    if (fresh) installRelease(registry, digest, runtime, config);
    return digest;
  };
  const baseline = install(8);
  const rollback = install(4);
  const forward = install(12);
  if (fresh) selector.activate(baseline);
  if (![baseline, rollback, forward].includes(selector.inspect()))
    throw Error("unexpected-repair-installation");
  return { baseline, rollback, forward, ...selector };
}

/** Release the write protection on this disposable fixture during test cleanup. */
export function removeRepairInstallations(folder: string): void {
  const registry = join(folder, "releases");
  if (!lstatSync(registry, { throwIfNoEntry: false })?.isDirectory()) return;
  for (const d of readdirSync(registry, { withFileTypes: true })) {
    if (d.isDirectory() && /^[0-9a-f]{64}$/u.test(d.name)) chmodSync(join(registry, d.name), 0o700);
  }
  rmSync(registry, { recursive: true });
}
