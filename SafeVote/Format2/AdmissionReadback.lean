import SafeVote.Format2.DefinitionReadback
import SafeVote.Format2.PacketReadback

/-! # Exact SVA1 readback for the recorder's public history

The wire stores each raw row once, in the nested SVD1. Its separately
indexed replacements and ordered ballots round-trip under the wire bounds.
This concerns framing only, independently of authentication or admission. -/

namespace SafeVote.Format2.Recording
open Profile PacketReader

structure AdmissionBounded (x : AdmissionWire.Input) : Prop where
  size : (encode x).size ≤ DefinitionWire.maxBytes
  rules : RulesBounded x.rules
  entries : x.rules.entries.length ≤ 256
  matched : x.rows.map RollPrefix.Row.raw = x.rules.entries
  leaves : x.roll.length ≤ 64
  roll : ∀ p ∈ x.roll, p.1.size ≤ headerLimit ∧ p.2.size ≤ headerLimit
  replacements : ∀ c ∈ Attachments.extract x.rows,
    c.2.1.size ≤ headerLimit ∧ c.2.2.size ≤ headerLimit
  ballots : x.ballots.length ≤ 256
  parts : (x.ballots.map (fun b => b.parts.length)).sum ≤ 4096
  evidence : ∀ b ∈ x.ballots, b.header.size ≤ headerLimit ∧ b.credential.size ≤ headerLimit ∧
    b.parts.length ≤ 256 ∧ ∀ p ∈ b.parts, p.size ≤ BallotPart.maxBytes

private noncomputable abbrev pairBytes (p : Bytes × Bytes) (tail : Bytes) :=
  framed p.1 (framed p.2 tail)

private noncomputable abbrev changeBytes (c : Attachments.Change) (tail : Bytes) :=
  fixed 4 c.1 ++ pairBytes c.2 tail

private theorem join {α : Type} (emit : Bytes → α → Bytes) (write : α → Bytes → Bytes)
    (step : ∀ acc x tail, emit acc x ++ tail = acc ++ write x tail)
    (xs : List α) (acc tail : Bytes) : xs.foldl emit acc ++ tail = acc ++ xs.foldr write tail := by
  induction xs generalizing acc with
  | nil => rfl
  | cons x xs ih => rw [List.foldl_cons, ih, step]; rfl

private theorem layout (x : AdmissionWire.Input) :
    encode x = fixed 4 0x53564131 ++ (fixed 4 x.roll.length ++
      (fixed 4 (Attachments.extract x.rows).length ++ (fixed 4 x.ballots.length ++
      framed (encodeRules x.rules) (x.roll.foldr pairBytes
        ((Attachments.extract x.rows).foldr changeBytes (x.ballots.foldr framedBallot .empty)))))) := by
  let field := fun (out b : Bytes) => out ++ fixed 4 b.size ++ b
  let two := fun (out : Bytes) (p : Bytes × Bytes) => field (field out p.1) p.2
  let change := fun (out : Bytes) (c : Attachments.Change) => two (out ++ fixed 4 c.1) c.2
  let body := fun (out : Bytes) (b : LockedLog.Earlier) =>
    b.parts.foldl field (field (field out b.header) b.credential ++ fixed 4 b.parts.length)
  have one := join field framed (by intros; simp only [field, framed, ByteArray.append_assoc])
  have bodies := join body framedBallot (by
    intros; unfold body; rw [one]; simp only [field, framedBallot, framed, ByteArray.append_assoc])
  have changes := join change changeBytes (by
    intros; simp only [change, changeBytes, two, field, pairBytes, framed, ByteArray.append_assoc])
  have pairs := join two pairBytes (by
    intros; simp only [two, field, pairBytes, framed, ByteArray.append_assoc])
  let head := "SVA1".toUTF8 ++ fixed 4 x.roll.length ++ fixed 4 (Attachments.extract x.rows).length ++
    fixed 4 x.ballots.length
  change x.ballots.foldl body ((Attachments.extract x.rows).foldl change
    (x.roll.foldl two (field head (encodeRules x.rules)))) = _
  rw [← ByteArray.append_empty (b := x.ballots.foldl body _), bodies, changes, pairs]
  simp only [field, head, framed, show "SVA1".toUTF8 = fixed 4 0x53564131 by decide +kernel,
    ByteArray.append_assoc]

theorem encoded_rules_le (x : AdmissionWire.Input) :
    (encodeRules x.rules).size ≤ (encode x).size := by
  rw [layout]
  simp only [framed, ByteArray.size_append]
  omega

private theorem step {α β : Type} {first : Reader α} {a : α} {s t : Cursor}
    {k : α → Reader β} {goal : β × Cursor} (h : first.run s = .ok (a, t))
    (next : (k a).run t = .ok goal) : (first >>= k).run s = .ok goal := by
  rw [StateT.run_bind, h]
  exact next

private theorem read_pair (p : Bytes × Bytes) (small : p.1.size ≤ headerLimit ∧
    p.2.size ≤ headerLimit) : Reads (do return (← frame headerLimit, ← frame headerLimit))
      pairBytes (fun _ => 0) p := by
  intro s tail h _
  obtain ⟨u, a, left, pu⟩ := read_frame (tail := framed p.2 tail) h small.1
  obtain ⟨v, b, rest, pv⟩ := read_frame (tail := tail) left small.2
  refine ⟨v, ?_, rest, pv.trans pu⟩
  apply step a
  apply step b
  rfl

private theorem read_change (c : Attachments.Change) (fit : c.1 < 256 ^ 4)
    (small : c.2.1.size ≤ headerLimit ∧ c.2.2.size ≤ headerLimit) :
    Reads (do return (← number, ← frame headerLimit, ← frame headerLimit))
      changeBytes (fun _ => 0) c := by
  intro s tail h _
  obtain ⟨u, idx, left, pu⟩ := read_number (tail := pairBytes c.2 tail) h fit
  obtain ⟨v, a, next, pv⟩ := read_frame (tail := framed c.2.2 tail) left small.1
  obtain ⟨w, b, rest, pw⟩ := read_frame (tail := tail) next small.2
  refine ⟨w, ?_, rest, pw.trans (pv.trans pu)⟩
  apply step idx
  apply step a
  apply step b
  rfl

private theorem lift_ok {α : Type} {a : α} {result : Check α} (ok : result = .ok a) (s : Cursor) :
    (liftM result : Reader α).run s = .ok (a, s) := by
  subst result
  rfl

/-- A bounded packet whose rows carry exactly the nested log entries decodes
    to the original rules, full ordered rows, roll and ballot evidence. -/
theorem read_encode {x : AdmissionWire.Input} (h : AdmissionBounded x) :
    AdmissionWire.read (encode x) = .ok x := by
  have nrows : x.rows.length ≤ 256 := by simpa [← h.matched] using h.entries
  have nchanges := Nat.le_trans (Attachments.extract_length x.rows) nrows
  let start : Cursor := {input := encode x, remaining := DefinitionWire.maxBytes}
  have init : Remaining start (encode x) :=
    ⟨⟨.empty, by simp [start], rfl⟩, h.size, Nat.le_refl _⟩
  rw [layout] at init
  obtain ⟨a, magic, ha, pa⟩ := read_number init (by decide)
  obtain ⟨b, leaves, hb, pb⟩ := read_count ha (by have := h.leaves; omega) h.leaves
  obtain ⟨c, replacements, hc, pc⟩ := read_count hb (by omega) nchanges
  obtain ⟨d, ballots, hd, pd⟩ := read_count hc (by have := h.ballots; omega) h.ballots
  unfold framed at hd
  obtain ⟨e, rules, he, pe⟩ := read_frame hd h.rules.size
  obtain ⟨f, roll, hf, pf⟩ := read_uncharged he (fun p hp => read_pair p (h.roll p hp))
  obtain ⟨g, changes, hg, pg⟩ := read_uncharged hf (fun c hc =>
    read_change c (by have := (Attachments.extract_position hc).2; omega) (h.replacements c hc))
  have room : g.parts = 4096 := by rw [pg, pf, pe, pd, pc, pb, pa]
  obtain ⟨t, evidence, ht, _⟩ := read_many hg (fun b hb => by
    obtain ⟨header, credential, count, parts⟩ := h.evidence b hb
    exact read_ballot b header credential count parts) (by rw [room]; exact h.parts)
  have attached : Attachments.attach x.rules.entries (Attachments.extract x.rows) = .ok x.rows := by
    rw [← h.matched]
    exact Attachments.attach_extract _
  unfold AdmissionWire.read
  refine Checked.bind_ok.mpr ⟨(), Checked.require_ok.mpr (decide_eq_true h.size), ?_⟩
  refine Checked.bind_ok.mpr ⟨(x, t), ?_, rfl⟩
  apply step magic
  rw [ite_eq_left (beq_self_eq_true _)]
  apply step leaves
  apply step replacements
  apply step ballots
  apply step rules
  apply step (lift_ok (read_encodeRules h.rules) e)
  rw [ite_eq_left h.entries]
  apply step roll
  apply step changes
  apply step evidence
  apply step (show (get : Reader Cursor).run t = .ok (t, t) from rfl)
  rw [ite_eq_left (beq_iff_eq.mpr ht.done)]
  apply step (lift_ok attached t)
  rfl

end SafeVote.Format2.Recording
