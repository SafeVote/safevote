// Rehearsal custodian for one voting or canvass key. Keep the administrative
// capability off the recorder's signing channel. The custodian supplies the
// original locations, including a separately retained authority database.
import { bindCloseSigner, type CloseSigner, type CloseSignerScope } from "./close-signer.ts";
import type { Operators } from "./operator.ts";
import { openSignerProvisioning, type ProvisioningState } from "./signer-provisioning.ts";

type Stage = "voting" | "canvass";
type Key = Operators[Stage];

export interface CloseSignerFiles {
  readonly decisionPath: string;
  readonly checkpointPath: string;
  readonly signerPath: string;
}

export interface CloseProvisioning {
  createCheckpoint(): void;
  confirmEmpty(): void;
  issue(key: Key): CloseSigner;
  reopen(key: Key): CloseSigner;
  snapshot(): ProvisioningState;
  fence(): void;
  close(): void;
}

/** Creating the outside decision requires a separate provisioning action.
 * A restart must open the retained decision even when both local files
 * are missing. Never infer permission to create from an absent file. */
export async function openCloseProvisioning(
  stage: Stage,
  files: CloseSignerFiles,
  scope: CloseSignerScope,
  create = false,
): Promise<CloseProvisioning> {
  const { decisionPath, checkpointPath, signerPath } = files;
  const bound = await bindCloseSigner(stage, scope);
  const binding = { role: stage, scopeDigest: bound.scopeDigest, checkpointPath, signerPath };
  const authority = openSignerProvisioning(
    decisionPath,
    binding,
    (use) => bound.check(use),
    create,
  );

  function connect(key: Key, issue: boolean): CloseSigner {
    if (typeof key !== "function") throw Error("invalid-close-key");
    const checkpoint = authority.openCheckpoint(issue);
    try {
      const signer = bound.open(
        signerPath,
        checkpoint,
        (statement) => {
          // A fence can arrive after a grant and before the key call.
          checkpoint.admit();
          return key(statement);
        },
        issue,
      );
      try {
        checkpoint.publish();
        return {
          async sign(input) {
            checkpoint.admit();
            const row = await signer.sign(input);
            // The key may have completed while the writer was withdrawn.
            // Keep the verified result but withhold the reply in that case.
            checkpoint.admit();
            return row;
          },
          close() {
            try {
              signer.close();
            } finally {
              checkpoint.close();
            }
          },
        };
      } catch (error) {
        signer.close();
        throw error;
      }
    } catch (error) {
      checkpoint.close();
      throw error;
    }
  }

  return {
    createCheckpoint: () => authority.createCheckpoint(),
    confirmEmpty: () => authority.confirmEmpty(),
    issue: (key) => connect(key, true),
    reopen: (key) => connect(key, false),
    snapshot: () => authority.snapshot(),
    fence: () => authority.fence(),
    close: () => authority.close(),
  };
}
