// A supervised local election using only the public write-in fixture and its test keys.
import { openCountPacket } from "../remote/format2/open-operator.ts";
import { produceOpenSums } from "../remote/format2/open-sum.ts";
import type { OpenCountJob } from "../remote/organizer/open-count-port.ts";
import { createOpenCountJob } from "../scripts/dev/open-count.ts";
import { fixedOpenCountAuthorities, signOpenCountRow } from "./open-count-authorities.ts";
import { openCountPrefix } from "./open-count-prefix.ts";
import { openSumResponse } from "./open-sum-response.ts";

export async function openCountRehearsal(): Promise<OpenCountJob> {
  const authority = fixedOpenCountAuthorities();
  const { pins } = authority;
  const source = openCountPrefix(authority.original);
  const shares = openSumResponse(source.sums);
  const count = (statement: Buffer) => signOpenCountRow(pins, statement, authority.canvass);
  // First create the signed cross-check sum that the organizer will review.
  // The reviewed digest includes this exact row alongside the shuffle evidence.
  const sums = await produceOpenSums(pins, source.closed, { count }, () => shares);
  const prefix = openCountPacket(source.closed, sums, source.units);
  return createOpenCountJob(pins, prefix, { count, witness: authority.witness });
}
