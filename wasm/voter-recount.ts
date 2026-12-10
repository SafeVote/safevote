// Public recount only. The classic protocol script owns all ballot operations.
import { count } from "./voter-core.ts";

globalThis.SafeVoteCount = count;
