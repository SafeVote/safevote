// Every shot's drawing, by the id its storyboard entry carries.
import type { Draw } from "../engine/stage.ts";
import { booth } from "./booth.ts";
import { counted } from "./counted.ts";
import { hook } from "./hook.ts";
import { mailShot } from "./mail.ts";
import { outro } from "./outro.ts";
import { proof } from "./proof.ts";
import { recount } from "./recount.ts";
import { sealed } from "./sealed.ts";
import { sum } from "./sum.ts";
import { title } from "./title.ts";

/** The drawing for each shot id in video/storyboard.ts. */
export const draws: Readonly<Record<string, Draw>> = {
  hook,
  booth,
  mail: mailShot,
  title,
  sealed,
  proof,
  sum,
  recount,
  counted,
  outro,
};
