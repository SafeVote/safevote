import { openCloseSigner, type CloseSigner, type CloseSignerScope } from "./close-signer.ts";
import type { CountSignerCheckpoint } from "./count-signer-checkpoint.ts";
import type { Operators } from "./operator.ts";

export type VotingSignerScope = CloseSignerScope;
export type VotingSigner = CloseSigner;

export function openVotingSigner(
  path: string,
  checkpoint: CountSignerCheckpoint,
  scope: VotingSignerScope,
  key: Operators["voting"],
  create = false,
): Promise<VotingSigner> {
  return openCloseSigner("voting", path, checkpoint, scope, key, create);
}
