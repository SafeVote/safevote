// Validate the transport of a Lean review. No signature, clock comparison,
// quorum selection or election arithmetic is delegated to the host.
import { matchedViews, type Report } from "./agreement-report-response.ts";
import { amendedTallyShape, tallyShape } from "./tally-response.ts";

export const MAX_REVIEW_BYTES: number = 1024 * 1024;
export const sourceOverhead: number = 3417;
export interface Assessment {
  readonly threshold: number;
  readonly quorum: boolean;
  readonly inWindow: readonly number[];
  readonly stale: readonly number[];
  readonly future: readonly number[];
  readonly source: null | {
    readonly issuedAt: number;
    readonly inWindow: boolean;
    readonly keyDigest: string;
    readonly packetDigest: string;
  };
}
export interface Review extends Report {
  readonly policy: {
    readonly now: number;
    readonly maxAge: number;
    readonly futureSkew: number;
    readonly sourcesRequired: boolean;
  };
  readonly satisfied: boolean;
  readonly assessment: { readonly left: Assessment; readonly right: Assessment };
}
type Result = Review | { readonly refusal: string };
export interface ReviewShape {
  readonly left: number;
  readonly right: number;
  readonly required: boolean;
  readonly now: number;
  readonly age: number;
  readonly skew: number;
}
export function reviewShape(policy: Uint8Array, left: Uint8Array, right: Uint8Array): ReviewShape {
  const required = policy.length === 4191;
  const offset = required ? sourceOverhead : 0;
  const view = new DataView(policy.buffer, policy.byteOffset, policy.byteLength);
  const size = policy[4] === 1 ? amendedTallyShape : tallyShape;
  const read = (i: number) => (view.byteLength >= i + 8 ? Number(view.getBigUint64(i)) : -1);
  return {
    left: size(left.subarray(offset)).size,
    right: size(right.subarray(offset)).size,
    required,
    now: read(5),
    age: read(13),
    skew: read(21),
  };
}
function fields(x: unknown, n: number): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x) && Object.keys(x).length === n;
}
const natural = (n: unknown): n is number =>
  typeof n === "number" && n >= 0 && Number.isSafeInteger(n);
const digest = (v: unknown): boolean => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
function assessment(v: unknown, side: unknown, required: boolean): v is Assessment {
  if (
    !fields(v, 6) ||
    !natural(v["threshold"]) ||
    v["threshold"] === 0 ||
    typeof v["quorum"] !== "boolean" ||
    !fields(side, 2)
  )
    return false;
  const final = side["final"];
  if (!fields(final, 5) || !Array.isArray(final["witnesses"])) return false;
  const remaining = new Set<number>();
  for (const w of final["witnesses"]) {
    if (!fields(w, 3) || !natural(w["index"])) return false;
    remaining.add(w["index"]);
  }
  for (const key of ["inWindow", "stale", "future"]) {
    const group = v[key];
    if (!Array.isArray(group)) return false;
    let previous = -1;
    for (const index of group) {
      if (!natural(index) || index <= previous || !remaining.delete(index)) return false;
      previous = index;
    }
  }
  if (remaining.size !== 0) return false;
  const s = v["source"];
  return required
    ? fields(s, 4) &&
        digest(s["keyDigest"]) &&
        digest(s["packetDigest"]) &&
        natural(s["issuedAt"]) &&
        typeof s["inWindow"] === "boolean"
    : s === null;
}
function checked(
  value: unknown,
  shape: ReviewShape,
  status?: number | null,
): { bytes: Uint8Array; result: Result } {
  if (value instanceof Uint8Array && value.length > 0 && value.length <= MAX_REVIEW_BYTES) {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(value);
    if ((status === undefined || status === 1) && /^refuse [a-z][a-z0-9.-]{0,127}$/.test(text))
      return { bytes: value, result: { refusal: text.slice(7) } };
    if ((status === undefined || status === 0) && !/[\r\n]/.test(text)) {
      const r: unknown = JSON.parse(text);
      if (fields(r, 5) && typeof r["satisfied"] === "boolean") {
        const pair = matchedViews(r["left"], r["right"], shape.left, shape.right),
          p = r["policy"],
          a = r["assessment"];
        if (
          pair &&
          fields(p, 4) &&
          natural(p["now"]) &&
          p["now"] === shape.now &&
          natural(p["maxAge"]) &&
          p["maxAge"] === shape.age &&
          natural(p["futureSkew"]) &&
          p["futureSkew"] === shape.skew &&
          p["sourcesRequired"] === shape.required &&
          fields(a, 2) &&
          assessment(a["left"], r["left"], shape.required) &&
          assessment(a["right"], r["right"], shape.required)
        )
          return {
            bytes: value,
            result: {
              ...pair,
              satisfied: r["satisfied"],
              policy: {
                now: p["now"],
                maxAge: p["maxAge"],
                futureSkew: p["futureSkew"],
                sourcesRequired: shape.required,
              },
              assessment: { left: a["left"], right: a["right"] },
            },
          };
      }
    }
  }
  throw Error("invalid-review-response");
}

export function reviewResponse(
  value: unknown,
  shape: ReviewShape,
  status?: number | null,
): Uint8Array {
  return checked(value, shape, status).bytes;
}
export function parseReview(value: unknown, shape: ReviewShape): Result {
  return checked(value, shape).result;
}
