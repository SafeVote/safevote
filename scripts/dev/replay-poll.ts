import { replaySqlitePoll } from "../../remote/format2/sqlite-replay.ts";
import { replayPollCommand } from "../replay-poll.ts";

await replayPollCommand(replaySqlitePoll);
