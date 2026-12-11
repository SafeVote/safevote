import SafeVote.Format2.OpenedBallots

/-! Synthetic US Letter print layout for the checked binary open-ballot preview.
    Each sheet carries its ballot's audit ID outside the voting area. -/
namespace SafeVote.Format2.PrintExport
open Profile

private def optionsPerSheet := 3
private def maxFileBytes := 16 * 1024 * 1024

private def header := "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\"><title>SafeVote paper remakes</title>\n<style>\n" ++
  "@page{size:letter portrait;margin:0.65in}*{box-sizing:border-box}body{margin:0;color:#111;background:white;font:12pt/1.28 sans-serif}article{max-width:7.2in;margin:0 auto;overflow-wrap:anywhere}article+article{break-before:page}header{border-bottom:2pt solid;padding-bottom:8pt}h1{font-size:16pt;margin:4pt 0}p{margin:4pt 0}h2{font-size:14pt;margin:10pt 0 6pt}ul{margin:0;padding:0;list-style:none}li{display:grid;grid-template-columns:1.25in 1fr;gap:8pt;padding:5pt 0;border-top:0.5pt solid #999;break-inside:avoid}footer{margin-top:12pt;border-top:2pt solid;padding-top:6pt;font-size:10pt}code{font-size:9pt;overflow-wrap:anywhere}@media screen{body{padding:16pt}article+article{margin-top:32pt}}\n</style></head><body>\n"

private def ending := "</body></html>"

/-- These labels occupy fixed-size sheets. Refuse excess length and direction
    overrides, which could make signed text overlap or disguise a mark. -/
private def label (s : String) : Check String := do
  require (s.utf8ByteSize ≤ 160) "limits.exceeded"
  require (!s.isEmpty && s.all fun c =>
    let n := c.toNat
    n ≥ 32 && !(127 ≤ n && n ≤ 159) && n != 0x061C && n != 0x200E && n != 0x200F &&
      !(0x2028 ≤ n && n ≤ 0x202E) && !(0x2066 ≤ n && n ≤ 0x2069)) "class.unsupported"
  return (s.replace "&" "&amp;" |>.replace "<" "&lt;" |>.replace ">" "&gt;"
    |>.replace "\"" "&quot;" |>.replace "'" "&#39;")

private def option (o : OpenedBallots.Selection) : Check String := do
  require (o.mark ≤ 1) "class.unsupported"
  let status := if o.mark == 1 then "<strong>Selected</strong>" else "<span>Unselected</span>"
  return "<li>" ++ status ++ "<bdi>" ++ (← label o.title) ++ "</bdi></li>\n"

private def sheets (n : Nat) := (n + optionsPerSheet - 1) / optionsPerSheet

private def appendBallot (file election : String) (b : OpenedBallots.Printable) : Check String := do
  let style ← label b.style
  let audit := Hash.Sha256.Hex.encode b.auditId.val
  let total := (b.contests.map fun c => sheets c.options.length).sum
  require (total > 0) "class.unsupported"
  let mut out := file
  let mut sheet := 0
  for c in b.contests do
    require (!c.options.isEmpty) "class.unsupported"
    let contest ← label c.title
    let choices := c.options.toArray
    for i in [:sheets choices.size] do
      sheet := sheet + 1
      let rows ← (choices.extract (i * optionsPerSheet) ((i + 1) * optionsPerSheet)).toList.mapM option
      let page := "<article><header><p>Paper remake &middot; Test layout</p><h1><bdi>" ++ election ++
        "</bdi></h1><p>Ballot style <bdi>" ++ style ++ "</bdi> &middot; Sheet " ++
        toString sheet ++ " of " ++ toString total ++ "</p></header>\n" ++
        "<section aria-label=\"Voting area\"><h2><bdi>" ++ contest ++ "</bdi></h2><ul>\n" ++
        String.join rows ++ "</ul></section>\n<footer>Ballot audit ID <code>" ++ audit ++
        "</code></footer></article>\n"
      require (out.utf8ByteSize + page.utf8ByteSize + ending.utf8ByteSize + 1 ≤ maxFileBytes) "limits.exceeded"
      out := out ++ page
  return out

/-- Render the selected signed style in display order. The file writer appends
    one LF; its digest covers that LF. -/
def render {pin code x} (view : OpenTally.View pin code x) : Check String := do
  let election ← label view.closed.definition.election.title
  let ballots ← OpenedBallots.forPrint view
  if ballots.isEmpty then return header ++ "<p>No opened ballots.</p>\n" ++ ending
  let body ← ballots.foldlM (fun out b => appendBallot out election b) header
  return body ++ ending

end SafeVote.Format2.PrintExport
