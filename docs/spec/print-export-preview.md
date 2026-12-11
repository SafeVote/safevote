# Paper remakes from opened ballots

The print preview produces one paper remake per verified opened ballot. Every option appears in the order a voter saw it, with **Selected** or **Unselected** beside its signed label. The ballot audit ID on each sheet matches the opened ballot and lets an auditor match a scanned record to the paper. [Example print file](../../examples/sv2/exchange/print.html)

## Page layout

This preview uses a synthetic US Letter layout. Each sheet names the election and ballot style, gives the sheet number and total for that ballot, and shows one contest with up to three options. A longer contest continues on the next sheet under the same contest name. A rule separates the voting area from the audit ID. Print the HTML at actual size on US Letter with browser headers and footers turned off. A jurisdiction supplying its own ballot artwork, target coordinates or scanner registration marks needs a layout profile for that design.

The verified opening supplies the audit ID and binary marks. A natural mix unit must identify exactly one complete signed style, and all contests must use the same open mix group. The exporter joins marks to option IDs before applying the style's signed contest and option order. A merged unit can hide which contests appeared on an individual ballot, and two styles can carry the same set of contests. Both cases return `class.unsupported`. [Style projection](../../SafeVote/Format2/OpenedBallots.lean)

## File bytes

The file is UTF-8 HTML with a fixed doctype, inline stylesheet and one final LF. Its SHA-256 digest includes that LF. Ballots retain the verified unit, chunk and row order. The renderer uses lowercase hexadecimal for the 32-byte audit ID, and decimal sheet numbers starting at one for each ballot. An empty turnout produces a document reading “No opened ballots.” [Renderer and literal template](../../SafeVote/Format2/PrintExport.lean)

Signed labels enter HTML text nodes with `&`, `<`, `>`, double quote and apostrophe escaped as `&amp;`, `&lt;`, `&gt;`, `&quot;` and `&#39;`. The renderer bounds each displayed label or style ID at 160 UTF-8 bytes and the complete file at 16 MiB. It rejects empty labels, control characters, explicit direction marks and overrides, and Unicode line or paragraph separators. The file contains its own styles and uses system fonts. It loads offline.

In the example, the West style lists No before Yes. The first sheet marks Yes and the second marks No. The SHA-256 digest of the HTML is `4f10f965e3259d41f7dfbba6839cea1531f5bfdfe0552a4cb43c087cc90807b3`.
