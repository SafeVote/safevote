// Ephemeral rehearsal adapters. Each operation closes over one distinct key.
// The setup coordinator checks the requested role and Lean checks the signed
// statements. These in-process signers do not simulate independent custody.
import { createCheckpointSigner, type CheckpointSigner } from "./checkpoint.ts";
import { createTestSigner } from "./signing.ts";

export interface AuthoritySigner {
  readonly publicKey: Uint8Array;
  sign(kind: string, message: Uint8Array, scope: string): Promise<Uint8Array>;
}

interface Pair {
  readonly row: AuthoritySigner;
  readonly record: AuthoritySigner;
}

export interface TestAuthorities {
  readonly issuer: Pair;
  readonly reviewer: Pair;
  readonly east: Pair;
  readonly west: Pair;
  readonly authority: Pair;
  readonly intake: CheckpointSigner;
  readonly witness: CheckpointSigner;
  readonly witnessRecord: AuthoritySigner;
}

function scoped(type: "row" | "record", ...allowed: string[]): AuthoritySigner {
  const key = createTestSigner(type);
  return Object.freeze({
    get publicKey() {
      return key.publicKey;
    },
    async sign(kind: string, message: Uint8Array, scope: string) {
      if (!allowed.includes(kind)) throw Error("unexpected-role");
      return key.sign(kind, message, scope);
    },
  });
}

function registrar(allowScheduleExtension: boolean): Pair {
  return Object.freeze({
    row: scoped("row", "roll-amend"),
    record: allowScheduleExtension
      ? scoped("record", "lock", "definition-amend")
      : scoped("record", "lock"),
  });
}

function guardian(allowOpenTally: boolean): Pair {
  return Object.freeze({
    row: allowOpenTally
      ? scoped("row", "ceremony-commit", "ceremony-share", "mix-row", "open-row")
      : scoped("row", "ceremony-commit", "ceremony-share"),
    record: scoped("record", "ceremony-final"),
  });
}

export function createTestAuthorities(
  options: { allowScheduleExtension?: true; allowOpenTally?: true } = {},
): TestAuthorities {
  const allowOpenTally =
    Object.hasOwn(options, "allowOpenTally") && options.allowOpenTally === true;
  return Object.freeze({
    issuer: registrar(options.allowScheduleExtension === true),
    reviewer: registrar(options.allowScheduleExtension === true),
    east: guardian(allowOpenTally),
    west: guardian(allowOpenTally),
    authority: Object.freeze({
      row: allowOpenTally ? scoped("row", "ballots-row") : scoped("row"),
      record: scoped("record", "close-row", "count-row"),
    }),
    intake: createCheckpointSigner(),
    witness: createCheckpointSigner(),
    witnessRecord: scoped("record", "close-row"),
  });
}
