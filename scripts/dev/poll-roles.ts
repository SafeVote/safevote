// The running supervisor retains these two values after draining the old
// binding. Neither is reconstructed from the files being reopened.
import { join } from "node:path";
import { openAccessCheckpoint } from "../../remote/organizer/access-checkpoint.ts";
import type { PollBinding, PollDirectory } from "../../remote/organizer/approval-store.ts";
import { pollAccess } from "../../remote/organizer/management.ts";
import { bindPollAccess } from "../../remote/organizer/poll-access.ts";
import type { Succession } from "../../remote/organizer/succession.ts";

export interface RetainedRoles {
  readonly id: string;
  readonly observed: Succession;
}

type Directory = PollDirectory & { close(): void };

export function openPollRoles(
  folder: string,
  openDirectory: () => Directory,
  poll: PollBinding,
  prior: "create" | RetainedRoles,
): {
  readonly id: string;
  readonly directory: PollDirectory;
  readonly access: ReturnType<typeof pollAccess>;
  readonly bound: ReturnType<typeof bindPollAccess>;
  retain(): RetainedRoles;
  close(): void;
} {
  if (prior !== "create" && !prior.observed) throw Error("role-rollback");
  const path = join(folder, "withdrawal.sqlite");
  const checkpoint = openAccessCheckpoint(
    join(folder, "access.sqlite"),
    prior === "create",
    prior === "create" ? { path } : { path, id: prior.id },
  );
  let opened: Directory | undefined;
  function close() {
    try {
      opened?.close();
    } finally {
      checkpoint.close();
    }
  }
  try {
    const directory = openDirectory();
    opened = directory;
    if (prior === "create") {
      checkpoint.initialize(poll);
      directory.bindPoll(poll);
    }
    const id = checkpoint.withdrawalId;
    if (!id) throw Error("missing-withdrawal-authority");
    const access = pollAccess(checkpoint, prior === "create" ? undefined : prior.observed);
    const bound = bindPollAccess(access, directory, poll);
    return {
      id,
      directory,
      access,
      bound,
      retain: () => Object.freeze({ id, observed: access.snapshot(directory, poll) }),
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
