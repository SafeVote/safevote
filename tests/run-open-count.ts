// Explicit test-only launcher for the supervised organizer rehearsal.
process.umask(0o077);
if (process.argv.length !== 2) {
  console.error("Usage: node tests/run-open-count.ts");
  process.exitCode = 1;
} else {
  const { openCountRehearsal } = await import("./open-count-rehearsal.ts");
  const { runOpenCountReview } = await import("../scripts/dev/open-count-review.ts");
  const job = await openCountRehearsal();
  console.log("Prepared the cross-check sum for the local write-in rehearsal.");
  console.log("Definition pin  " + job.scope.definition);
  console.log("Election code   " + job.scope.election);
  console.log("Count input SHA-256  " + job.scope.prefix);
  await runOpenCountReview(job);
}
