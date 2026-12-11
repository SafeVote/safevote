import { digest, object } from "../../clients/typescript/admission-response.ts";

export interface SavedReceipt {
  pin: string;
  code: string;
  tracker: string;
  revision: number;
}

export function savedReceipt(bytes: Uint8Array): SavedReceipt | undefined {
  try {
    const data: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!object(data) || Object.keys(data).length !== 4) return undefined;
    const { pin, code, tracker, revision } = data;
    if (
      digest(pin) &&
      digest(code) &&
      digest(tracker) &&
      typeof revision === "number" &&
      Number.isSafeInteger(revision) &&
      revision >= 1 &&
      revision <= 256
    )
      return { pin, code, tracker, revision };
    return undefined;
  } catch {
    return undefined;
  }
}
