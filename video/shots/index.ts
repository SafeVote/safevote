// Every shot's drawing, by the id its storyboard entry carries.
import type { Draw } from "../engine/stage.ts";
import { compare } from "./compare.ts";
import { counted } from "./counted.ts";
import { join } from "./join.ts";
import { limits } from "./limits.ts";
import { mailShot } from "./mail.ts";
import { outro } from "./outro.ts";
import { proven } from "./proven.ts";
import { question } from "./question.ts";
import { receipt } from "./receipt.ts";
import { recount } from "./recount.ts";
import { sealed } from "./sealed.ts";
import { signed } from "./signed.ts";
import { title } from "./title.ts";
import { totals } from "./totals.ts";
import { witnessed } from "./witnessed.ts";

/** The drawing for each shot id in video/storyboard.ts. */
export const draws: Readonly<Record<string, Draw>> = {
  question,
  title,
  mail: mailShot,
  sealed,
  signed,
  receipt,
  witnessed,
  totals,
  recount,
  counted,
  proven,
  compare,
  limits,
  join,
  outro,
};
