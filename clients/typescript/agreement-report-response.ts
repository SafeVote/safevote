// Check the transport only. Lean verifies the two histories, signatures and
// witness policies. The signed timestamps are not a source-freshness check.
export const MAX_AGREEMENT_REPORT_BYTES: number = 1024 * 1024;

export interface Witness {
  readonly index: number;
  readonly name: string;
  readonly signedAt: number;
}
export interface Checkpoint {
  readonly origin: string;
  readonly size: number;
  readonly root: string;
  readonly intakeSignedAt: number;
  readonly witnesses: readonly Witness[];
}
type View = { readonly throughCanvass: Checkpoint; readonly final: Checkpoint };
export type Report = { readonly left: View; readonly right: View };
type Result = Report | { readonly refusal: string };

function fields(x: unknown, count: number): x is Record<string, unknown> {
  return x !== null && typeof x === "object" && !Array.isArray(x) && Object.keys(x).length === count;
}

function natural(x: unknown): x is number {
  return typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
}

function name(x: unknown): boolean {
  return typeof x === "string" && /^(?:[0-9a-f]{2}){1,255}$/.test(x);
}

function checkpoint(x: unknown): x is Checkpoint {
  if (!fields(x, 5) || !name(x["origin"]) || !natural(x["size"]) || x["size"] === 0 ||
      typeof x["root"] !== "string" || !/^[0-9a-f]{64}$/.test(x["root"]) ||
      !natural(x["intakeSignedAt"]) || !Array.isArray(x["witnesses"]) ||
      x["witnesses"].length === 0) return false;
  let previous = -1;
  for (const witness of x["witnesses"]) {
    if (!fields(witness, 3) || !natural(witness["index"]) || witness["index"] <= previous ||
        !name(witness["name"]) || !natural(witness["signedAt"])) return false;
    previous = witness["index"];
  }
  return true;
}

function view(x: unknown, size: number): x is View {
  return fields(x, 2) && checkpoint(x["throughCanvass"]) && checkpoint(x["final"]) &&
    x["throughCanvass"].origin === x["final"].origin &&
    x["throughCanvass"].size <= size && x["final"].size === size;
}

function same(a: Checkpoint, b: Checkpoint): boolean {
  return a.origin === b.origin && a.size === b.size && a.root === b.root;
}

export function matchedViews(left: unknown, right: unknown, leftSize: number, rightSize: number): Report | null {
  return view(left, leftSize) && view(right, rightSize) &&
    same(left.throughCanvass, right.throughCanvass) && same(left.final, right.final)
    ? {left, right} : null;
}

function checked(
  value: unknown, leftSize: number, rightSize: number, status?: number | null,
): { bytes: Uint8Array; result: Result } {
  if (value instanceof Uint8Array && value.length > 0 && value.length <= MAX_AGREEMENT_REPORT_BYTES) {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(value);
    if ((status === undefined || status === 1) && /^refuse [a-z][a-z0-9.-]{0,127}$/.test(text))
      return { bytes: value, result: { refusal: text.slice(7) } };
    if ((status === undefined || status === 0) && !/[\r\n]/.test(text)) {
      const result: unknown = JSON.parse(text);
      if (fields(result, 2)) {
        const pair = matchedViews(result["left"], result["right"], leftSize, rightSize);
        if (pair) return { bytes: value, result: pair };
      }
    }
  }
  throw Error("invalid-agreement-report-response");
}

export function agreementReportResponse(
  value: unknown, leftSize: number, rightSize: number, status?: number | null,
): Uint8Array {
  return checked(value, leftSize, rightSize, status).bytes;
}

export function parseAgreementReport(
  value: unknown, leftSize: number, rightSize: number, status?: number | null,
): Result {
  return checked(value, leftSize, rightSize, status).result;
}
