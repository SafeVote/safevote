// Shot 5, step 2 of 3. The voter is handed a signed receipt with no choices on it. After the
// close it is matched against the final record and the answer comes back: counted.
import { put, slip, text, tick } from "../art/kit.ts";
import { palette } from "../art/palette.ts";
import type { Draw } from "../engine/stage.ts";
import { column, enter } from "./parts.ts";

const entries = ["c07d…119b", "5e2a…90f4", "9f3a…c21e", "1bd4…77a0", "e8c9…3f52"];
const mine = 2;
const record = { x: 1580, y: 420 };
const rowY = (index: number): number => -92 + index * 66;

export const counted: Draw = (take) => {
  const { m, layer, art, plain, cue } = take;
  const rows = entries
    .map((entry, index) => {
      const words = `${String(40 + index).padStart(4, "0")}  ${entry}`;
      const y = rowY(index);
      return (
        (index === mine
          ? `<rect data-p="found" x="-196" y="${y - 38}" width="392" height="56" rx="12" fill="${palette.hill}" stroke="${palette.mint}" stroke-width="3"/>`
          : "") + text(words, -172, y, 27, index === mine ? "cream" : "sage", { font: "mono" })
      );
    })
    .join("");
  const ledger =
    `<rect x="-220" y="-225" width="440" height="450" rx="24" fill="${palette.panel}" stroke="${palette.moss}" stroke-width="3"/>` +
    text(plain("record"), -186, -162, 36, "cream", { weight: 700 }) +
    rows;
  const receiptX = 1090;
  layer(
    column(take, 2) +
      art(
        `<path data-p="match" d="M${receiptX + 187} ${record.y + 58}C${receiptX + 250} ${record.y + 58} ${record.x - 260} ${record.y + 30} ${record.x - 198} ${record.y + 30}" fill="none" stroke="${palette.mint}" stroke-width="4" stroke-linecap="round"/>` +
          put(
            "receipt",
            receiptX,
            record.y,
            slip(plain("receipt"), [plain("position"), plain("tracker")]),
            1.1,
          ) +
          put(
            "none",
            receiptX,
            record.y + 162,
            `<g transform="translate(-126 -9)">${tick(17)}</g>` +
              text(plain("none"), -98, 2, 32, "glow", { weight: 620 }),
          ) +
          put("ledger", record.x, record.y, ledger) +
          put("tick", 1090, 850, tick(62)) +
          put("answer", 1180, 850, text(plain("answer"), 0, 44, 132, "cream", { font: "serif" })),
      ),
  );
  enter(take, 2);

  // The receipt prints. The record is there only once voting has closed.
  m.set("receipt", { opacity: 0, y: -60 }).to("receipt", { opacity: 1, y: 0 }, cue("receipt"), 0.9);
  m.appear("none", cue("none"), 0.5, 14);
  m.appear("ledger", cue("record"), 0.6, 30);
  m.stroke("match", cue("match"), cue("line") - cue("match"));
  m.set("found", { opacity: 0 }).to("found", { opacity: 1 }, cue("line"), 0.35);
  m.pop("tick", cue("counted"), 0.6).appear("answer", cue("counted") + 0.15, 0.6, 30);
};
