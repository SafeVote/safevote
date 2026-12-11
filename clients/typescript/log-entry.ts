// A structural view of the submitted entry. Version remains lossless across JSON.
export interface LogEntry {
  readonly rowType: string;
  readonly version: string;
  readonly critical: boolean;
  readonly id: string;
  readonly bodyDigest: string;
  readonly publicFieldsCbor: string;
}
export type LogEntryResult = { ok: true; entry: LogEntry } | { ok: false; error: string };
export const entryLimit: number = 65535;
export const entryReplyLimit: number = 2 * entryLimit + 512;

export function checkEntryInput(input: Uint8Array): void {
  if (!(input instanceof Uint8Array) || input.byteLength > entryLimit)
    throw RangeError("invalid-log-entry-input");
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function digest(value: unknown): value is string {
  return typeof value === "string" && value.length === 64 && !/[^a-f0-9]/.test(value);
}

export function checkedEntryResult(value: unknown, size: number): LogEntryResult {
  if (object(value) && Object.keys(value).length === 2) {
    const code = value["error"];
    if (value["ok"] === false && typeof code === "string" && code.length <= 128 &&
        /^[a-z]/.test(code) && !/[^a-z0-9.-]/.test(code))
      return { ok: false, error: code };
    const x = value["entry"];
    if (value["ok"] === true && object(x) && Object.keys(x).length === 6) {
      const rowType = x["rowType"], version = x["version"], critical = x["critical"];
      const id = x["id"], bodyDigest = x["bodyDigest"], publicFieldsCbor = x["publicFieldsCbor"];
      if (typeof rowType === "string" && rowType.length > 0 && rowType.length <= 64 &&
          !/[^a-zA-Z0-9_.:-]/.test(rowType) &&
          typeof version === "string" && version.length <= 20 && /^(0|[1-9][0-9]*)$/.test(version) &&
          !/[^0-9]/.test(version) && BigInt(version) <= 0xffffffffffffffffn &&
          typeof critical === "boolean" && digest(id) && digest(bodyDigest) &&
          typeof publicFieldsCbor === "string" && publicFieldsCbor.length >= 2 &&
          (publicFieldsCbor.length & 1) === 0 && publicFieldsCbor.length / 2 + rowType.length + 72 <= size &&
          /^[89]/.test(publicFieldsCbor) && !/[^a-f0-9]/.test(publicFieldsCbor))
        return { ok: true, entry: { rowType, version, critical, id, bodyDigest, publicFieldsCbor } };
    }
  }
  throw Error("invalid-log-entry-response");
}

export function parseEntryReply(bytes: Uint8Array, size: number, status?: number | null): LogEntryResult {
  if (bytes.length <= entryReplyLimit) {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      const refused = text.startsWith("refuse ");
      if ((status === undefined || status === (refused ? 1 : 0)) && !/[\r\n]/.test(text)) {
        return checkedEntryResult(refused ? { ok: false, error: text.slice(7) }
          : { ok: true, entry: JSON.parse(text) as unknown }, size);
      }
    } catch {
      // Never forward untrusted reply bytes as a diagnostic.
    }
  }
  throw Error("invalid-log-entry-response");
}
