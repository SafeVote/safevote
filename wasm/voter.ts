// Use a fresh local worker for each Lean ballot operation.
import { leanBallot } from "../remote/lean-ballot.ts";
import { challenge, checkBody, seal } from "./client.ts";
import { core, count } from "./voter-core.ts";

globalThis.SafeVoteBox = leanBallot(SafeVotePlatform, {
  seal: (input) => seal(core(), input),
  checkBody: (input) => checkBody(core(), input),
  challenge: (input) => challenge(core(), input),
});
globalThis.SafeVoteCount = count;
