// Terminal adapter for private, paired enrollment in a synthetic poll.
import type { TestDevice } from "../../remote/format2/device.ts";
import { connectHolder } from "./holder-channel.ts";
import { activateHolder } from "./holder-delivery.ts";
import { readHolderIdentity } from "./holder-identity.ts";

export async function pairHolder(
  device: TestDevice,
  prompt: (question: string) => Promise<string>,
  signal: AbortSignal,
  persist: (file: File) => Promise<void>,
): Promise<{ file: File; expected: string }> {
  const identityFolder = await prompt("Enrollment identity folder");
  const input = await prompt("Enrollment port");
  if (!/^[1-9][0-9]{0,4}$/.test(input) || Number(input) > 65535) throw Error("invalid-port");
  signal.throwIfAborted();
  const identity = await readHolderIdentity(identityFolder);
  const channel = await connectHolder(Number(input), identity, signal).finally(() => {
    identity.key.fill(0);
  });
  try {
    return await activateHolder(
      channel,
      device,
      {
        async enroll(scope, digest) {
          console.log("Compare these values with the election organizer before enrolling.");
          console.log("Approved definition " + scope.definition);
          console.log("Approved roll " + scope.roll);
          console.log("Approved election code " + scope.code);
          console.log("Enrollment digest " + digest);
          return (await prompt("Type enroll to approve")) === "enroll";
        },
        async bind(handle, digest) {
          console.log("Confirm the handle and assignment code before binding this key.");
          console.log("Voter handle " + handle);
          console.log("Assignment code " + digest);
          return (await prompt("Type bind to approve")) === "bind";
        },
      },
      signal,
      persist,
    );
  } finally {
    channel.close();
  }
}
