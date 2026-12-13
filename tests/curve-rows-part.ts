import { generateCurvePart } from "./generate-curve-parts.ts";
import { sha } from "./results-export-fixture.ts";

/** Public fixture witnesses for the city ballot under the generator G. */
export function curveRowPart(ballot: Uint8Array): Buffer {
  const shape = { contestId: "city", bound: 1, limit: 1, ranked: false, marks: [1, 0] };
  return Buffer.from(generateCurvePart(shape, ballot, sha(Buffer.from("curve-row-part seed")), 1n));
}
