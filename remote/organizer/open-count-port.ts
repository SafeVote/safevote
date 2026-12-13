// A read-only election result assigned to an organizer. No signing capabilities.
import {
  isOpenTallyReport,
  type OpenTallyReport,
} from "../../clients/typescript/open-tally-response.ts";
import { isFields } from "../fields.ts";

export interface OpenCountReport extends OpenTallyReport {
  definition: string;
  election: string;
  digest: string;
}

export interface OpenCountArchive {
  readonly report: OpenCountReport;
  file(): Buffer;
}

export type ResolveOpenCount = (issuer: string, reference: string) => OpenCountArchive | undefined;

function digest(value: unknown): boolean {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}
export function isOpenCountReport(value: unknown): value is OpenCountReport {
  if (!isFields(value) || Object.keys(value).length !== 5) return false;
  const { definition, election, digest: hash, ...report } = value;
  return digest(definition) && digest(election) && digest(hash) && isOpenTallyReport(report);
}
