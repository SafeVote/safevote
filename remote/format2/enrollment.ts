// Test device orchestration. Only the enrollment receipt crosses into setup.
// A failed or interrupted round retires every ephemeral signer it started.
import { openTestDevice, type TestDevice } from "./device.ts";
import { beginEnrollment, type VoterKeys } from "./enrollment-proof.ts";

export interface TestRoll {
  readonly keys: VoterKeys;
  readonly primary: TestDevice;
  readonly second: TestDevice;
  readonly replacement: TestDevice;
  bind(code: string): Promise<void>;
  close(): Promise<void>;
}
export async function openTestRoll(): Promise<TestRoll> {
  const devices: TestDevice[] = [];
  let closed: Promise<void> | undefined;
  function close() {
    return (closed ??= Promise.all(devices.map((device) => device.close())).then(() => undefined));
  }
  try {
    const starts = await Promise.allSettled(Array.from({ length: 4 }, () => openTestDevice()));
    for (const result of starts) if (result.status === "fulfilled") devices.push(result.value);
    for (const result of starts) if (result.status === "rejected") throw result.reason;
    const [primary, quiet, second, replacement] = devices;
    if (!primary || !quiet || !second || !replacement) throw Error("device-unavailable");
    const enrollment = await beginEnrollment(devices.map((device) => device.publicKey));
    const signatures = await Promise.all(
      devices.map((device, i) => {
        const message = enrollment.messages[i];
        if (!message) throw Error("verifier-failure");
        return device.enroll(message);
      }),
    );
    const keys = await enrollment.complete(signatures);
    // The nonvoting slot has no ballot-signing role in this rehearsal.
    await quiet.close();
    let bound = false;
    return {
      keys,
      primary,
      second,
      replacement,
      close,
      async bind(code) {
        if (closed || bound) throw Error("roll-unavailable");
        bound = true;
        try {
          await Promise.all([primary, second, replacement].map((device) => device.bind(code)));
        } catch (error) {
          await close();
          throw error;
        }
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
