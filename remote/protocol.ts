// Node rehearsal only. Browsers use wasm/voter.ts with the same ballot adapter.
import { runBox } from "./native-box.ts";
import { leanBallot } from "./lean-ballot.ts";
import { platform } from "./platform.ts";
export type * from "./platform.ts";

const run = (input: Uint8Array<ArrayBuffer>) => runBox("private-box", input);
globalThis.SafeVoteBox = leanBallot(platform, { seal: run, checkBody: run, challenge: run });
