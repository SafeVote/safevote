// make video-preview: serves the film on this computer and redraws it whenever a file under
// video/ is saved. The page keeps its place in the film across a reload.
import { check, serve, writeScript } from "./site.ts";

try {
  check();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
}
writeScript();
const served = await serve(true, Number(process.env["PORT"]) || 4173);
console.log(
  `The film is playing at ${served.url}\nCtrl-C stops it. Restart after adding sound files.`,
);
