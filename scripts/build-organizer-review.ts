// Build the Format 2 organizer without a legacy voter, practice verifier,
// device signer, or Wasm toolchain. Lean runs on the setup host.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
  define: { SV_REVIEW_ONLY: "true", "process.env.NODE_ENV": '"production"' },
});
for (const path of Object.keys(script.metafile.inputs))
  if (
    /^(tests|engine|wasm|ui\/web|remote\/(format2|platform|protocol|vault))/.test(path) ||
    /^ui\/i18n\/(?:locales\/[^/]+\/)?voter\.ts$/.test(path)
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
    readFileSync("remote/organizer/operation.css", "utf8"),
);
copyFileSync("ui/web/fonts/source-sans-3.woff2", join(out, "sans.woff2"));
copyFileSync("ui/web/fonts/stix-two-text.woff2", join(out, "serif.woff2"));
for (const name of ["source-sans-3-LICENSE.txt", "stix-two-text-LICENSE.txt"])
  copyFileSync(join("ui/web/fonts", name), join(out, name));
copyFileSync("ui/components/LICENSE.md", join(out, "shadcn-solid-LICENSE.md"));
const html = readFileSync("remote/organizer/index.html", "utf8").replace(
  /^[ \t]*<script src="\/(?:example|verifier|protocol)\.js" defer><\/script>\n/gm,
  "",
);
writeFileSync(
  join(out, "index.html"),
  withIntegrity(html, (address) => {
    if (address !== "/organizer.js" && address !== "/organizer.css")
      throw Error("Unexpected review resource");
    return readFileSync(join(out, address));
  }),
);
