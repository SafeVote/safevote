// Build the Format 2 organizer without a legacy voter, practice verifier,
// device signer, or Wasm toolchain. Lean runs on the setup host.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve, sep } from "node:path";
import { build } from "esbuild";
import { solidPlugin } from "esbuild-plugin-solid";
import { withIntegrity } from "./integrity.ts";

const out = "build/organizer-review";
const script = await build({
  entryPoints: ["remote/organizer/organizer.tsx"],
  plugins: [solidPlugin()],
  bundle: true,
  target: "es2022",
  minify: true,
  legalComments: "inline",
  write: false,
  metafile: true,
  define: { "process.env.NODE_ENV": '"production"' },
});
// Several server modules, including handover and succession, also bundle
// cleanly for browsers. Admit only the dashboard and its public dependencies.
const browserFiles = new Set([
  "remote/organizer/organizer.tsx",
  "remote/organizer/account-events.ts",
  "remote/organizer/account-host.ts",
  "remote/fields.ts",
  "remote/organizer/setup-host.ts",
  "remote/organizer/utc.ts",
  "remote/organizer/setup-view.tsx",
  "remote/organizer/open-count-host.tsx",
  "remote/organizer/open-count-view.tsx",
  "remote/organizer/open-count-port.ts",
  "clients/typescript/open-tally-response.ts",
  "clients/typescript/tally-response.ts",
  "clients/typescript/canvass-response.ts",
  "clients/typescript/admission-response.ts",
  "clients/typescript/definition-response.ts",
  "clients/typescript/definition-review.ts",
  "clients/typescript/text.ts",
  "remote/organizer/operation-host.tsx",
  "remote/organizer/operation.tsx",
  "remote/organizer/operation-port.ts",
  "remote/organizer/review-port.ts",
  "remote/format2/schedule.ts",
  "remote/format2/ballot-profile.ts",
  "ui/format2-voter/transport.ts",
  "ui/i18n/index.ts",
  "ui/i18n/organizer.ts",
]);
// esbuild resolves the shared node_modules symlink in a clean rebuild.
const dependencies = realpathSync("node_modules") + sep;
for (const path of Object.keys(script.metafile.inputs))
  if (
    !browserFiles.has(path) &&
    !resolve(path).startsWith(dependencies) &&
    !/^(ui\/components|remote\/organizer\/logic)\//.test(path) &&
    !/^ui\/i18n\/locales\/[^/]+\/organizer\.ts$/.test(path)
  )
    throw Error("Unexpected organizer dependency: " + path);
const [bundle] = script.outputFiles;
if (
  !bundle ||
  script.outputFiles.length !== 1 ||
  /SafeVotePlatform|SafeVoteWeb|\/manage\/(?:elections|create|freeze|invite)|SafeVote\/control-1/.test(
    bundle.text,
  )
)
  throw Error("Unexpected legacy code in the review workspace");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "organizer.js"), bundle.contents);
const theme = execFileSync("node_modules/.bin/tailwindcss", ["-i", "ui/styles.css", "--minify"], {
  encoding: "utf8",
});
writeFileSync(
  join(out, "organizer.css"),
  theme +
    "\n" +
    readFileSync("remote/organizer/organizer.css", "utf8") +
    "\n" +
    readFileSync("remote/organizer/operation.css", "utf8") +
    "\n" +
    readFileSync("remote/organizer/open-count.css", "utf8"),
);
copyFileSync("ui/web/fonts/source-sans-3.woff2", join(out, "sans.woff2"));
copyFileSync("ui/web/fonts/stix-two-text.woff2", join(out, "serif.woff2"));
for (const name of ["source-sans-3-LICENSE.txt", "stix-two-text-LICENSE.txt"])
  copyFileSync(join("ui/web/fonts", name), join(out, name));
copyFileSync("ui/components/LICENSE.md", join(out, "shadcn-solid-LICENSE.md"));
const html = readFileSync("remote/organizer/index.html", "utf8");
writeFileSync(
  join(out, "index.html"),
  withIntegrity(html, (address) => {
    if (address !== "/organizer.js" && address !== "/organizer.css")
      throw Error("Unexpected review resource");
    return readFileSync(join(out, address));
  }),
);
