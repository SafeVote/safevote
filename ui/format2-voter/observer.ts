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

// The notice is an independent trust input, never a field from the history.
export interface ObserverNotice {
  readonly identity: string;
  readonly source: string;
  readonly observerCode: string;
}

export async function readNotice(file: File): Promise<Uint8Array> {
  const size = file.size;
  if (!Number.isSafeInteger(size) || size < 1 || size > 1024) throw Error("observer");
  const bytes = await file.arrayBuffer();
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength !== size) throw Error("observer");
  return new Uint8Array(bytes);
}

function hex(bytes: Uint8Array) {
  if (bytes.length !== 32) throw Error("observer");
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function fields(bytes: Uint8Array) {
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object" || !("identity" in value) || !("source" in value))
    throw Error("observer");
  return { text, value };
}

export function parseNotice(bytes: Uint8Array, pin: Uint8Array, code: Uint8Array): ObserverNotice {
  if (!(bytes instanceof Uint8Array) || bytes.length < 1 || bytes.length > 1024)
    throw Error("observer");
  const { text, value } = fields(bytes);
  const { identity, source } = value;
  if (
    typeof identity !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9@._+-]{0,254}$/.test(identity) ||
    typeof source !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(source) ||
    !("observerCode" in value) ||
    typeof value.observerCode !== "string" ||
    !/^[0-9a-f]{64}$/.test(value.observerCode)
  )
    throw Error("observer");
  const observerCode = value.observerCode;
  // Require exactly the operator's canonical file for the open assignment.
  const expected = {
    definition: hex(pin),
    election: hex(code),
    format: "safevote-observer-notice-v1",
    identity,
    mode: "test",
    observerCode,
    source,
  };
  if (text !== JSON.stringify(expected) + "\n") throw Error("observer");
  return { identity, source, observerCode };
}

// Lean has authenticated this exact envelope, including its canonical JSON.
// Bind the labels the voter approved to the signed fields as well as the code.
export function checkObserverLabels(packet: Uint8Array, notice: ObserverNotice): void {
  const offset = observerHistoryOffset(packet);
  if (offset === undefined) throw Error("observer");
  const { value } = fields(packet.subarray(observerCodeBytes + 8, offset));
  if (value.identity !== notice.identity || value.source !== notice.source) throw Error("observer");
}
