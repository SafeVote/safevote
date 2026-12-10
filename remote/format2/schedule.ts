import { isFields } from "../fields.ts";

/** Unix seconds, including the two retention deadlines signed in the definition. */
export interface TestSchedule {
  readonly opens: number;
  readonly closes: number;
  readonly publicUntil: number;
  readonly archiveUntil: number;
}

function seconds(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

// Capture each value once and leave voting and retention ordering to Lean.
export function copySchedule(value: unknown): TestSchedule | undefined {
  if (!isFields(value) || Reflect.ownKeys(value).length !== 4) return undefined;
  for (const key of ["opens", "closes", "publicUntil", "archiveUntil"])
    if (!Object.hasOwn(value, key)) return undefined;
  const { opens, closes, publicUntil, archiveUntil } = value;
  if (!seconds(opens) || !seconds(closes) || !seconds(publicUntil) || !seconds(archiveUntil))
    return undefined;
  return Object.freeze({ opens, closes, publicUntil, archiveUntil });
}

// Only an omitted schedule selects the manual rehearsal.
export function scheduleFields(proposal: { readonly schedule?: TestSchedule }): {
  readonly schedule?: TestSchedule;
} {
  if (!("schedule" in proposal)) return {};
  const schedule = copySchedule(proposal.schedule);
  if (!schedule || !Object.hasOwn(proposal, "schedule")) throw Error("invalid-wire");
  return { schedule };
}
