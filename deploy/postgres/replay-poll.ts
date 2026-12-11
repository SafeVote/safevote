import { replayPollCommand } from "../../scripts/replay-poll.ts";
import { connectPollStore } from "./poll-store.ts";

await replayPollCommand(async (pins, retainedPath) => {
  const store = await connectPollStore();
  try {
    return await store.replay(pins, retainedPath);
  } finally {
    await store.close();
  }
});
