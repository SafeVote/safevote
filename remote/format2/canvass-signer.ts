import { openCloseSigner, type CloseSigner, type CloseSignerScope } from "./close-signer.ts";
import type { CountSignerCheckpoint } from "./count-signer-checkpoint.ts";
import type { Operators } from "./operator.ts";

export type CanvassSignerScope = CloseSignerScope;
export type CanvassSigner = CloseSigner;

export function openCanvassSigner(
  path: string,
  checkpoint: CountSignerCheckpoint,
  scope: CanvassSignerScope,
  key: Operators["canvass"],
  create = false,
): Promise<CanvassSigner> {
  return openCloseSigner("canvass", path, checkpoint, scope, key, create);
}
