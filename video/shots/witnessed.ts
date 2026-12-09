// Shot 7, step 4 of 7. Four witnesses replay the whole record. Three sign the same final
// version, which closes it.
import { letter, padlock, person, put, text, tick } from "../art/kit.ts";
import { palette } from "../art/palette.ts";
import { inOut, linear } from "../engine/ease.ts";
import type { Draw } from "../engine/stage.ts";
import { column, enter } from "./parts.ts";

const entries = ["a91f…03c2", "5e2a…90f4", "9f3a…c21e", "1bd4…77a0", "e8c9…3f52", "40b7…d16e"];
const record = { x: 1130, y: 500 };
const rowY = (index: number): number => -178 + index * 74;
const witnessY = (index: number): number => 230 + index * 165;
const signers = [0, 1, 3];

export const witnessed: Draw = (take) => {
  const { m, layer, art, plain, cue } = take;
  const rows = entries
    .map(
      (entry, index) =>
        `<g data-p="row"><g transform="translate(-150 ${rowY(index)}) scale(.62)">${letter()}</g>` +
        text(`${String(index + 1).padStart(4, "0")}  ${entry}`, -104, rowY(index) + 9, 26, "mist", {
          font: "mono",
        }) +
        `</g>`,
    )
    .join("");
  const ledger =
    `<rect x="-205" y="-290" width="410" height="580" rx="24" fill="${palette.panel}" stroke="${palette.moss}" stroke-width="3"/>` +
    text(plain("record"), -172, -232, 36, "cream", { weight: 700 }) +
    `<path d="M-150 ${rowY(0)}V${rowY(5)}" stroke="${palette.moss}" stroke-width="3"/>` +
    `<g transform="translate(0 ${rowY(0)})"><rect data-p="scan" x="-188" y="-32" width="376" height="64" rx="12" fill="${palette.mint}" fill-opacity=".22"/></g>` +
    rows;
  const closed =
    `<rect x="-205" y="-42" width="410" height="84" rx="20" fill="${palette.gold}" stroke="${palette.ink}" stroke-width="2.6"/>` +
    `<g transform="translate(-160 -2)">${padlock()}</g>` +
    text(plain("closed"), -126, 0, 30, "ink", { weight: 750 }) +
    text(plain("digest"), -126, 28, 21, "ink", { font: "mono" });
  const witnesses = [0, 1, 2, 3]
    .map(
      (index) =>
        `<path data-p="wire${index}" d="M1540 ${witnessY(index)}C1440 ${witnessY(index)} 1440 ${record.y} 1340 ${record.y}" fill="none" stroke="${palette.moss}" stroke-width="3" stroke-dasharray="3 9" stroke-linecap="round"/>` +
        put(`witness${index}`, 1600, witnessY(index), person("leaf"), 0.62) +
        put(`signed${index}`, 1700, witnessY(index) - 4, tick(26)),
    )
    .join("");
  layer(
    column(take, 4) +
      art(
        witnesses +
          put("ledger", record.x, record.y, ledger) +
          put("closed", record.x, record.y + 292, closed) +
          put(
            "count",
            1330,
            940,
            text(plain("count"), 0, 0, 60, "mint", { anchor: "end", weight: 750 }) +
              text(plain("countNote"), 18, -4, 34, "mist"),
          ),
      ),
  );
  enter(take, 4);

  const start = cue("record");
  m.appear("ledger", start - 0.5, 0.6, 30);
  m.all("row").forEach((row, index) => m.appear(row, start + index * 0.12, 0.4, 12));
  [0, 1, 2, 3].forEach((index) => m.appear(`witness${index}`, start + 0.5 + index * 0.12, 0.5, 16));

  // The witnesses read every entry in order.
  const read = cue("read");
  const sign = cue("sign");
  [0, 1, 2, 3].forEach((index) =>
    m
      .set(`wire${index}`, { opacity: 0 })
      .to(`wire${index}`, { opacity: 1 }, read + index * 0.1, 0.4),
  );
  m.set("scan", { opacity: 0 }).to("scan", { opacity: 1 }, read, 0.2);
  m.to("scan", { y: rowY(5) - rowY(0) }, read + 0.1, sign - read - 0.5, linear);
  m.to("scan", { opacity: 0 }, sign - 0.3, 0.3);

  // Three sign. The fourth is not needed.
  [0, 1, 2, 3].forEach((index) => m.set(`signed${index}`, { opacity: 0, scale: 0.5 }));
  signers.forEach((index, order) => {
    m.to(`signed${index}`, { opacity: 1 }, sign + order * 0.55, 0.2);
    m.to(`signed${index}`, { scale: 1 }, sign + order * 0.55, 0.5, inOut);
  });
  m.to(
    ["witness2", "wire2"].flatMap((name) => m.all(name)),
    { opacity: 0.35 },
    sign + 1.2,
    0.5,
  );
  m.appear("count", sign + 1.4);
  m.pop("closed", cue("closed"), 0.6);
};
