import {
  observerCodeBytes,
  observerHistoryOffset,
  observerLimit,
} from "../../clients/typescript/observer-input.ts";
export { observerLimit };

export async function readObserver(file: File): Promise<Uint8Array> {
  const size = file.size;
  if (!Number.isSafeInteger(size) || size < 10 || size > observerLimit) throw Error("observer");
  const bytes = await file.arrayBuffer();
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength !== size) throw Error("observer");
  return new Uint8Array(bytes);
}

export async function observerInput(
  code: string,
  read: () => Promise<Uint8Array>,
): Promise<{ packet: Uint8Array; history: Uint8Array }> {
  if (typeof code !== "string" || !/^[0-9a-f]{64}$/.test(code)) throw Error("observer");
  const bytes = await read();
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 10 || bytes.byteLength > observerLimit)
    throw Error("observer");
  // Copy once before inspecting offsets. A file port can reuse its buffer,
  // and the verifier may transfer or overwrite the complete packet.
  const packet = new Uint8Array(observerCodeBytes + bytes.byteLength);
  for (let i = 0; i < observerCodeBytes; i++)
    packet[i] = Number.parseInt(code.slice(2 * i, 2 * i + 2), 16);
  packet.set(bytes, observerCodeBytes);
  const offset = observerHistoryOffset(packet);
  if (offset === undefined) throw Error("observer");
  return { packet, history: packet.slice(offset) };
}
