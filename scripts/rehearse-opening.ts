// Stopped, test-profile opening review. The authority supplies the current head
// and explicit permission separately from the public evidence under review.
import { fileURLToPath } from "node:url";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { head } from "../remote/format2/routes.ts";
import { readBoundedFile } from "./read-bounded-file.ts";

export function reviewOpening(
  pin: string,
  code: string,
  evidence: Uint8Array,
  currentDecision: () =>
    | { pin: string; code: string; root: string; size: number; permission: "start" | "hold" }
    | undefined,
): void {
  if (![pin, code].every((s) => /^[0-9a-f]{64}$/.test(s))) throw Error("invalid-pins");
  const cli = fileURLToPath(new URL("../.lake/build/bin/safevote", import.meta.url));
  if (!(evidence instanceof Uint8Array) || evidence.length > 16 << 20)
    throw Error("invalid-opening-input");
  const result = runPublicVerifier(cli, ["check-opening-start", "test", pin, code], evidence);
  if (result.error) throw result.error;
  const line = result.stdout.toString();
  if (result.status === 1 && /^refuse [a-z][a-z0-9.-]{0,127}\n$/.test(line))
    throw Error(line.slice(7, -1));
  if (result.status !== 0 || !/^[^\r\n]+\n$/.test(line)) throw Error("invalid-opening-response");
  const report = head(JSON.parse(line));
  const decision = currentDecision();
  if (
    !decision ||
    decision.pin !== pin ||
    decision.code !== code ||
    decision.root !== report.root ||
    decision.size !== report.size
  )
    throw Error("unconfirmed-opening-head");
  if (decision.permission !== "start") throw Error("opening-not-authorized");
}

if (import.meta.main) {
  const [file, pin, code, size, root, consent] = process.argv.slice(2);
  if (
    process.argv.length !== 8 ||
    !file ||
    !pin ||
    !code ||
    !size ||
    !/^[1-9][0-9]{0,2}$/.test(size) ||
    !root ||
    !/^[0-9a-f]{64}$/.test(root) ||
    consent !== "--authorize-start"
  ) {
    console.error(
      "Usage: rehearse-opening.ts FILE PIN CODE CURRENT_SIZE CURRENT_ROOT --authorize-start",
    );
    process.exitCode = 2;
  } else {
    try {
      reviewOpening(pin, code, readBoundedFile(file, 16 << 20), () => ({
        pin,
        code,
        size: Number(size),
        root,
        permission: "start",
      }));
      console.log("Test opening review passed.");
    } catch {
      console.error("Opening review refused.");
      process.exitCode = 1;
    }
  }
}
