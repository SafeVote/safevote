// Transport check only. Lean independently replays both signed records.
export function agreementResponse(
  value: unknown, leftSize: number, rightSize: number, status?: number | null,
): Uint8Array {
  if (value instanceof Uint8Array && value.length > 0 && value.length <= 256) {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(value);
    if ((status === undefined || status === 1) && /^refuse [a-z][a-z0-9.-]{0,127}$/.test(text))
      return value;
    const match = /^agreed [0-9a-f]{64} ([1-9][0-9]*)$/.exec(text);
    if ((status === undefined || status === 0) && match && Number.isSafeInteger(leftSize) &&
        leftSize === rightSize && match[1] === String(leftSize)) return value;
  }
  throw Error("invalid-agreement-response");
}
