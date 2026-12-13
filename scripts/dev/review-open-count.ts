// Open a completed public SVU1 in an account-bound, local organizer session.
import { openTallyLimit } from "../../clients/typescript/open-tally-response.ts";
import { readBoundedFile } from "../read-bounded-file.ts";
import { runOpenCountReview } from "./open-count-review.ts";
import { prepareOpenCount } from "./open-count.ts";

const [definition, election, file] = process.argv.slice(2);
if (
  process.argv.length !== 5 ||
  !definition ||
  !/^[0-9a-f]{64}$/.test(definition) ||
  !election ||
  !/^[0-9a-f]{64}$/.test(election) ||
  !file
) {
  console.error("Usage: node scripts/dev/review-open-count.ts PIN CODE FILE");
  process.exitCode = 1;
} else {
  try {
    const archive = prepareOpenCount(
      { definition, election },
      readBoundedFile(file, openTallyLimit),
    );
    await runOpenCountReview(archive);
  } catch {
    console.error("Could not open the completed count. Check the pins, SVU1 file and local build.");
    process.exitCode = 1;
  }
}
