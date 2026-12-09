// Shot 1. A ballot is marked, goes into an envelope and leaves. Three questions remain.
import { ballot, mail, put } from "../art/kit.ts";
import { inOut, into } from "../engine/ease.ts";
import type { Draw } from "../engine/stage.ts";

export const question: Draw = ({ m, layer, art, say, cue }) => {
  layer(
    art(
      put(
        "parcel",
        960,
        440,
        put("ballot", 0, -40, ballot("ballot"), 1.2) + put("mail", 0, 40, mail(), 1.5),
      ),
    ) +
      `<p class="story"><span data-p="mark">${say("mark")}</span> <span data-p="send">${say("send")}</span> ` +
      `<span data-p="trust">${say("trust")}</span></p>` +
      `<div class="centre asks"><h1 class="display" data-p="first">${say("first")}</h1>` +
      `<h1 class="display" data-p="second">${say("second")}</h1>` +
      `<h1 class="display" data-p="third">${say("third")}</h1></div>`,
  );

  const mark = cue("mark");
  m.appear("ballot", 0.3).appear("mark", 0.5);
  m.stroke("ballot.first", mark, 0.45).stroke("ballot.second", mark + 0.55, 0.45);

  // The ballot shrinks into the envelope, which then leaves to the right.
  const send = cue("send");
  m.vanish("mark", send - 0.1, 0.3).appear("send", send + 0.1);
  m.set("mail", { opacity: 0, y: 70 }).to("mail", { opacity: 1, y: 0 }, send, 0.5);
  m.to("ballot", { scale: 0.42, y: 80 }, send + 0.15, 0.7, inOut);
  m.to("parcel", { x: 1500, y: -70, rotate: 5 }, send + 1.0, 0.95, into);
  m.to("parcel", { opacity: 0 }, send + 1.5, 0.4);

  m.vanish("send", cue("trust") - 0.1, 0.3).appear("trust", cue("trust") + 0.1);
  m.vanish("trust", cue("first") - 0.6);

  for (const name of ["first", "second", "third"]) m.appear(name, cue(name), 0.7, 44);
};
