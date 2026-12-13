// Connect the release lifecycle to the stopped SQLite evidence and its selected native verifier.
import { runPublicVerifier } from "../../clients/typescript/public-input.ts";
import { isFields } from "../../remote/fields.ts";
import { inspectRepair, type EvidencePaths } from "../../remote/format2/repair-evidence.ts";
import type { RepairHost } from "../../remote/format2/repair.ts";
import type { ElectionService } from "../../remote/format2/service.ts";
import type { RepairSelector } from "./repair-installation.ts";

export function repairHost(options: {
  paths: EvidencePaths;
  selector: RepairSelector;
  roles: () => string;
  now: () => number;
  open: () => Promise<ElectionService>;
  stop: () => Promise<void>;
}): RepairHost {
  const { selector, roles, now, open, stop } = options;
  const paths = {
    primaryPath: options.paths.primaryPath,
    retainedPath: options.paths.retainedPath,
    opening: Buffer.from(options.paths.opening),
    pins: { ...options.paths.pins },
  };
  function selected() {
    const release = selector.selected();
    if (
      release.pins.definition !== paths.pins.definition ||
      release.pins.election !== paths.pins.election
    )
      throw Error("wrong-installation");
    return release;
  }
  return {
    inspect() {
      selected();
      return selector.inspect();
    },
    activate: (digest) => selector.activate(digest),
    roles,
    now,
    stop,
    evidence: () => inspectRepair(paths),
    async open() {
      try {
        const digest = selector.inspect();
        const { verifier, pins } = selected();
        const service = await open();
        const head = await service.voter.head();
        if (
          !Buffer.isBuffer(head.history) ||
          !head.history.length ||
          head.history.length > 16 * 1024 * 1024
        )
          throw Error("repair-verifier-head");
        const result = runPublicVerifier(
          verifier,
          ["verify-admissions", "test", pins.definition, pins.election],
          head.history,
          24 * 1024 * 1024,
        );
        if (result.error || result.status !== 0) throw Error("repair-verifier-head");
        const checked: unknown = JSON.parse(result.stdout.toString("utf8"));
        if (
          !isFields(checked) ||
          !Number.isSafeInteger(checked["size"]) ||
          typeof checked["root"] !== "string" ||
          checked["size"] !== head.size ||
          checked["root"] !== head.root
        )
          throw Error("repair-verifier-head");
        if (selector.inspect() !== digest) throw Error("wrong-installation");
        return service;
      } catch (error) {
        await stop();
        throw error;
      }
    },
  };
}
