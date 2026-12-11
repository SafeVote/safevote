// Independent hosted voter entry point. The shared bundle guard also checks
// both worker graphs. No private assignment or signer enters the web root.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ballotBundle } from "./build-dev.ts";
import { withIntegrity } from "./integrity.ts";
import { readCoreNotices } from "./web-notices.ts";

const root = "build/format2-voter";
const notices = readCoreNotices();
mkdirSync(root, { recursive: true });
writeFileSync(join(root, "app.js"), await ballotBundle("ui/format2-voter/app.tsx"));
const theme = execFileSync("node_modules/.bin/tailwindcss", ["-i", "ui/styles.css", "--minify"], {
  encoding: "utf8",
});
writeFileSync(
  join(root, "style.css"),
  theme + "\n" + readFileSync("ui/format2-voter/style.css", "utf8"),
);
writeFileSync(
  join(root, "index.html"),
  withIntegrity(readFileSync("ui/format2-voter/index.html", "utf8"), (address) => {
    if (address !== "/app.js" && address !== "/style.css") throw Error("Unexpected voter asset");
    return readFileSync(join(root, address));
  }),
);
for (const [name, bytes] of notices) writeFileSync(join(root, name), bytes);
copyFileSync("ui/components/LICENSE.md", join(root, "shadcn-solid-LICENSE.md"));
