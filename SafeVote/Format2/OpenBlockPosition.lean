import SafeVote.Format2.MixInputSource
import SafeVote.Format2.OpenDecrypt
import SafeVote.Format2.OpenTally

namespace SafeVote.Format2.OpenDecrypt
open Profile
variable {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
  {v : Lifecycle.Checked d code base}

/-- Both readers use the text dimensions in the signed contest. -/
def WidthOK (c : Definition.Contest) : Prop :=
  c.shape.textCiphertexts = (c.writeIns.map (fun l => l.slots * l.width)).getD 0

private theorem contest_width {caps us cs raw allow registered c}
    (ok : Definition.contest caps us cs raw allow registered = .ok c) : WidthOK c := by
  unfold Definition.contest at ok
  split at ok
  · iterate 13 obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
    cases Checked.pure_ok.mp ok
    rfl
  · cases ok

theorem parsed_width (d : Definition.Checked caps mode pin raw) {c : Definition.Contest}
    (mem : c ∈ d.election.contests) : WidthOK c := by
  have ok := d.parsed
  unfold Definition.parse at ok
  obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
  conv at ok => lhs; whnf
  split at ok
  · iterate 6 obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨⟨_, _, _⟩, _, ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
    iterate 2 obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨⟨_, _⟩, _, ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨⟨_, _⟩, _, ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨cs, checked, ok⟩ := Checked.bind_ok.mp ok
    iterate 5 obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
    have eq := Checked.pure_ok.mp ok
    rw [← eq] at mem
    change c ∈ cs at mem
    obtain ⟨i, atC⟩ := List.mem_iff_getElem?.mp mem
    obtain ⟨length, each⟩ := ContestProof.traversal checked
    obtain ⟨lt, _⟩ := List.getElem?_eq_some_iff.mp atC
    rw [length] at lt
    obtain ⟨_, atI, read⟩ := each (List.getElem?_eq_getElem lt)
    cases Option.some.inj (atI.symm.trans atC)
    exact contest_width read
  · cases ok

def mixLayout (chosen : List (MixInput.Selection v)) : List OpenPlaintext.Contest :=
  chosen.map fun s => ⟨s.shape.columns, s.shape.bound, s.contest.writeIns⟩

theorem mixLayout_eq {chosen : List (MixInput.Selection v)} {p : MixInput.Prepared}
    (h : p.contests = chosen.map MixInput.Selection.contest) : OpenTally.layout p = mixLayout chosen := by
  simp [OpenTally.layout, mixLayout, h, List.map_map, Function.comp_def, MixInput.Selection.shape]

private theorem source_width {s : MixInput.Selection v} {merged b block}
    (width : WidthOK s.contest) (src : MixInput.BlockSource s merged b block) :
    block.length = (OpenPlaintext.Contest.mk s.shape.columns s.shape.bound s.contest.writeIns).width := by
  rcases src with ⟨_, c, marks, chunks, _, _, _, read, parsed, rfl, owners⟩ | ⟨_, _, _, rfl⟩
  · have marksLen := (SumAggregate.read_ok read).1
    simp only [List.length_append, List.length_map, marksLen, OpenPlaintext.Contest.width]
    congr 1
    cases eq : s.contest.writeIns with
    | none =>
      simp only [MixInput.text, eq] at parsed
      obtain ⟨_, _, h⟩ := Checked.bind_ok.mp parsed
      cases Checked.pure_ok.mp h
      rfl
    | some layout =>
      have len := congrArg List.length (owners layout eq).2
      simpa using len
  · simpa only [List.length_replicate, OpenPlaintext.Contest.width, MixInput.Selection.shape] using
      congrArg (s.shape.columns + ·) width

private theorem locate {chosen : List (MixInput.Selection v)} {blocks : List MixInput.Row}
    {merged b s i} (widths : ∀ t ∈ chosen, WidthOK t.contest)
    (all : ∀ k : Nat, Option.Rel (fun t block => MixInput.BlockSource t merged b block)
      chosen[k]? blocks[k]?) (atI : chosen[i]? = some s) :
    ∃ block, MixInput.BlockSource s merged b block ∧
      ∀ j < block.length, blocks.flatten[OpenPlaintext.offset OpenPlaintext.Contest.width
        (mixLayout chosen) i + j]? = block[j]? := by
  induction chosen generalizing i blocks with
  | nil => simp at atI
  | cons x xs ih =>
    cases blocks with
    | nil => simpa using all 0
    | cons h t =>
      have head : MixInput.BlockSource x merged b h := by simpa using all 0
      cases i with
      | zero =>
        cases Option.some.inj atI
        exact ⟨h, head, fun j hj => by simpa [OpenPlaintext.offset] using
          (List.getElem?_append_left (l₂ := t.flatten) hj)⟩
      | succ i =>
        obtain ⟨block, src, pos⟩ := ih (fun a ha => widths a (by simp [ha]))
          (fun k => all (k + 1)) atI
        refine ⟨block, src, fun j hj => ?_⟩
        have len := source_width (widths x (by simp)) head
        simp only [mixLayout, List.map_cons, OpenPlaintext.offset, List.take_succ_cons,
          List.sum_cons, List.flatten_cons] at *
        rw [← len, Nat.add_assoc, List.getElem?_append_right (by omega)]
        simpa using pos j hj

theorem row_block_at {chosen : List (MixInput.Selection v)} {merged b cells s i}
    (widths : ∀ t ∈ chosen, WidthOK t.contest) (ok : MixInput.row chosen merged b = .ok cells)
    (atI : chosen[i]? = some s) :
    ∃ block, MixInput.BlockSource s merged b block ∧ ∀ j < s.shape.columns,
      cells[OpenPlaintext.offset OpenPlaintext.Contest.width (mixLayout chosen) i + j]? = block[j]? := by
  obtain ⟨blocks, rfl, all⟩ := MixInput.row_sources ok
  obtain ⟨block, src, pos⟩ := locate widths all atI
  have len := source_width (widths _ (List.mem_of_getElem? atI)) src
  refine ⟨block, src, fun j hj => pos j ?_⟩
  simp only [OpenPlaintext.Contest.width] at len
  omega

end SafeVote.Format2.OpenDecrypt
