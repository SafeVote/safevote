// Public review data and the host's account-bound operation on one signed prefix.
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

export interface OpenCountScope {
  readonly definition: string;
  readonly election: string;
  readonly prefix: string;
}

export interface OpenCountJob {
  readonly scope: OpenCountScope;
  readonly archive: OpenCountArchive | undefined;
  finish(): Promise<OpenCountArchive>;
}

export type ResolveOpenCountJob = (issuer: string, reference: string) => OpenCountJob | undefined;

function digest(value: unknown): boolean {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}
export function isOpenCountScope(value: unknown): value is OpenCountScope {
  return (
    isFields(value) &&
    Object.keys(value).length === 3 &&
    digest(value["definition"]) &&
    digest(value["election"]) &&
    digest(value["prefix"])
  );
}
export function isOpenCountReport(value: unknown): value is OpenCountReport {
  if (!isFields(value) || Object.keys(value).length !== 5) return false;
  const { definition, election, digest: hash, ...report } = value;
  return digest(definition) && digest(election) && digest(hash) && isOpenTallyReport(report);
}
