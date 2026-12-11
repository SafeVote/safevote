// Offline, one-shot test-election receipt report. Paths and private tracker
// never appear in the output or the native verifier's command line.
import { readRequestFile } from "./dev/file-signer.ts";
import { checkReceiptSources } from "./dev/receipt-sources.ts";
import { approvalFileLimit, observerLimit } from "../clients/typescript/observer-input.ts";
import { tallyLimit } from "../clients/typescript/tally-response.ts";

const read = (path: string, limit: number) => readRequestFile(path, limit).catch(() => null);
async function source(fingerprint: string, notice: string, copy: string) {
  const approval = await read(notice, approvalFileLimit);
  const bundle = await read(copy, observerLimit);
  return approval && bundle ? { fingerprint, approval, bundle } : null;
}

const args = process.argv.slice(2);
const trustedClock = args[0] === "--trusted-clock";
if (trustedClock) args.shift();
const [
  definition,
  election,
  ticket,
  firstPin,
  firstApproval,
  firstCopy,
  secondPin,
  secondApproval,
  secondCopy,
  final,
] = args;
if (
  args.length < 9 ||
  args.length > 10 ||
  !definition ||
  !election ||
  !ticket ||
  !firstPin ||
  !firstApproval ||
  !firstCopy ||
  !secondPin ||
  !secondApproval ||
  !secondCopy
) {
  console.error(
    "Usage: node scripts/check-receipt-sources.ts [--trusted-clock] PIN CODE RECEIPT APPROVAL_PIN_1 APPROVAL_1 COPY_1.svj APPROVAL_PIN_2 APPROVAL_2 COPY_2.svj [FINAL.svt]",
  );
  process.exitCode = 2;
} else {
  try {
    const report = await checkReceiptSources(
      { definition, election },
      await read(ticket, 4096),
      await source(firstPin, firstApproval, firstCopy),
      await source(secondPin, secondApproval, secondCopy),
      final ? await read(final, tallyLimit) : null,
      trustedClock ? () => Math.floor(Date.now() / 1000) : undefined,
    );
    console.log(JSON.stringify(report));
    if (report.checkpoints === "conflict" || report.checkpoints === "unavailable")
      process.exitCode = 1;
  } catch {
    console.error("Receipt check unavailable. Check the independently supplied election pins.");
    process.exitCode = 1;
  }
}
