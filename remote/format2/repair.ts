// A single supervisor owns the live election ports, the stopped release
// selector and an independently retained journal. A supervisor restart
// never gives a caller live ports based on an old authorization alone.
import { hash, randomBytes } from "node:crypto";
import { isFields } from "../fields.ts";
import type { Pins } from "./recording.ts";
import type { ElectionService } from "./service.ts";
import { checkKeys, verifyApprovals, type Approvals, type RepairKeys } from "./repair-approval.ts";
import type { RepairEvidence } from "./repair-evidence.ts";
import type { RepairJournal } from "./repair-journal.ts";
import { repairPorts } from "./repair-ports.ts";
import {
  decodeState,
  digest,
  direction,
  numberField,
  observation,
  policy,
  type Direction,
  type State,
} from "./repair-state.ts";

export interface RepairHost {
  inspect(): string;
  activate(digest: string): void;
  open(): Promise<ElectionService>;
  stop(): Promise<void>;
  evidence(): Promise<RepairEvidence>;
  roles(): string;
  now(): number;
}

export interface ReleaseControl {
  service(): ElectionService;
  suspend(): Promise<void>;
  propose(direction: Direction, target: string): string;
  install(statement: string, approvals: Approvals): Promise<void>;
  restore(action: () => Promise<void>): Promise<void>;
  reconcile(): Promise<string>;
  resume(statement: string, approvals: Approvals): Promise<void>;
  promote(target: string): void;
}

// A routine deployment may select an approved tree only before the election
// release is locked. The supervisor is the sole owner of the selector.
export function promoteBeforeLock(journal: RepairJournal, host: RepairHost, target: string): void {
  if (journal.entries().length) throw Error("release-locked");
  host.activate(digest(target));
  if (host.inspect() !== target) throw Error("wrong-installation");
}

function active(release: string): State {
  return { phase: "active", source: release, target: release, direction: null, retained: null };
}

export async function superviseRelease(
  journal: RepairJournal,
  pins: Pins,
  keys: RepairKeys,
  host: RepairHost,
): Promise<ReleaseControl> {
  const trusted = Object.freeze({ authority: keys.authority, reviewer: keys.reviewer });
  checkKeys(trusted);
  const binding = policy(pins, trusted);
  let cursor = journal.head();
  const prior = journal.entries().at(-1);
  let state: State;
  let ports: ReturnType<typeof repairPorts> | undefined;
  let busy = false;

  function requirePhase(phase: State["phase"]) {
    if (state.phase !== phase || cursor !== journal.head()) throw Error("release-suspended");
  }
  function save(
    next: State,
    event: string,
    decision?: { statement: string; approvals: Approvals },
  ) {
    const entry = JSON.stringify({
      policy: binding,
      previous: cursor,
      id: randomBytes(32).toString("hex"),
      event,
      state: next,
      ...decision,
    });
    cursor = journal.append(cursor, entry);
    state = next;
  }
  function furnish(service: ElectionService) {
    const lease = cursor;
    ports = repairPorts(service, () => state.phase === "active" && lease === journal.head());
  }
  async function exclusive<T>(operation: () => T | Promise<T>): Promise<T> {
    if (busy) throw Error("release-busy");
    busy = true;
    try {
      return await operation();
    } finally {
      busy = false;
    }
  }
  function installed(expected: string) {
    if (host.inspect() !== expected) throw Error("wrong-installation");
  }
  async function stopped() {
    return observation(await host.evidence(), host.roles());
  }
  async function pause() {
    if (state.phase === "active") {
      requirePhase("active");
      const draining = ports?.drain();
      ports = undefined;
      save({ ...state, phase: "stopping" }, "suspend");
      await draining;
    }
    requirePhase("stopping");
    await host.stop();
    const retained = await stopped();
    installed(state.source);
    save({ ...state, phase: "suspended", retained }, "retain");
  }
  function windowOpen() {
    const e = state.retained;
    const now = numberField(host.now());
    if (!e) throw Error("release-suspended");
    if (e.frozen || (e.closes !== null && now >= e.closes)) {
      // The poll may expire while operators are comparing stopped copies.
      // Preserve that decision even if the next supervisor sees an older clock.
      save({ ...state, phase: "expired" }, "expire");
      throw Error("release-closed");
    }
    if ((e.high !== null && now < e.high) || (e.opens !== null && now < e.opens))
      throw Error("release-closed");
  }
  async function compare() {
    windowOpen();
    const observed = await stopped();
    installed(state.target);
    if (JSON.stringify(observed) !== JSON.stringify(state.retained))
      throw Error("release-discrepancy");
    windowOpen();
  }
  function message(purpose: "install" | "resume", next: State) {
    return JSON.stringify({
      format: "safevote-release-decision-1",
      purpose,
      policy: binding,
      head: cursor,
      source: next.source,
      target: next.target,
      direction: next.direction,
      evidence: next.retained,
    });
  }
  function proposal(kind: Direction, target: string) {
    requirePhase("suspended");
    installed(state.source);
    if (target === state.source) throw Error("unchanged-release");
    const next: State = {
      ...state,
      phase: "installing",
      direction: direction(kind),
      target: digest(target),
    };
    return { next, statement: message("install", next) };
  }
  function accepted(statement: string, expected: string, signatures: Approvals) {
    if (statement !== expected) throw Error("wrong-release-decision");
    const approvals = { ...signatures };
    verifyApprovals(trusted, expected, approvals);
    return { statement, approvals };
  }
  function finishInstall() {
    requirePhase("installing");
    const release = host.inspect();
    if (release === state.source) {
      save(
        { ...state, phase: "suspended", target: state.source, direction: null },
        "install-failed",
      );
      return false;
    }
    installed(state.target);
    save({ ...state, phase: "installed" }, "installed");
    return true;
  }
  if (prior === undefined) {
    const baseline = digest(host.inspect());
    save(active(baseline), "lock");
    try {
      const service = await host.open();
      installed(baseline);
      furnish(service);
    } catch (error) {
      await host.stop();
      throw error;
    }
  } else {
    state = decodeState(prior, binding);
    if (state.phase === "active" || state.phase === "stopping") await pause();
    else if (state.phase === "installing") finishInstall();
    else if (state.phase === "ready") save({ ...state, phase: "installed" }, "restart");
    installed(state.target);
  }

  const control: ReleaseControl = {
    service() {
      requirePhase("active");
      if (!ports) throw Error("release-suspended");
      return ports.service;
    },
    promote(target) {
      promoteBeforeLock(journal, host, target);
    },
    suspend: () => exclusive(pause),
    propose(kind, target) {
      if (busy) throw Error("release-busy");
      return proposal(kind, target).statement;
    },
    install(statement, signatures) {
      return exclusive(() => {
        if (typeof statement !== "string" || statement.length > 65536)
          throw Error("wrong-release-decision");
        const input: unknown = JSON.parse(statement);
        if (!isFields(input)) throw Error("wrong-release-decision");
        const p = proposal(direction(input["direction"]), digest(input["target"]));
        save(p.next, "authorize-install", accepted(statement, p.statement, signatures));
        host.activate(state.target);
        if (!finishInstall()) throw Error("wrong-installation");
      });
    },
    restore(action) {
      return exclusive(async () => {
        if (state.phase !== "ready") requirePhase("installed");
        save({ ...state, phase: "installed" }, "restore");
        await action();
      });
    },
    reconcile() {
      return exclusive(async () => {
        if (state.phase === "ready") save({ ...state, phase: "installed" }, "invalidate");
        requirePhase("installed");
        await compare();
        save({ ...state, phase: "ready" }, "reconcile");
        return message("resume", state);
      });
    },
    resume(statement, signatures) {
      return exclusive(async () => {
        requirePhase("ready");
        const decision = accepted(statement, message("resume", state), signatures);
        // Retire this comparison before any asynchronous recheck. Failure,
        // restart or another restore requires a fresh pair of decisions.
        save({ ...state, phase: "installed" }, "check-resumption", decision);
        await compare();
        try {
          const service = await host.open();
          const observed = await service.voter.head();
          if (
            observed.size !== state.retained?.size ||
            observed.root !== state.retained.root ||
            hash("sha256", observed.history) !== state.retained.history ||
            host.roles() !== state.retained.roles
          )
            throw Error("release-discrepancy");
          installed(state.target);
          windowOpen();
          save(active(state.target), "resume");
          furnish(service);
        } catch (error) {
          await host.stop();
          throw error;
        }
      });
    },
  };
  return Object.freeze(control);
}
