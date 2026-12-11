import SafeVote.Format2.AdmissionReadback
import SafeVote.Format2.DefinitionCanonical

/-! # Exact re-encoding of accepted SVA1 histories

Each successful reader step fixes its contribution to the consumed prefix.
Track the remaining part count across ballots as well as each field's cap.
The attachment scan recovers the indexed replacements without any additional
alignment premise. This concerns framing, before authentication. -/

namespace SafeVote.Format2.Recording
open Profile PacketReader

private noncomputable abbrev consumed (s : Cursor) := s.input.extract 0 s.pos
private noncomputable abbrev field (out b : Bytes) := out ++ fixed 4 b.size ++ b
private noncomputable abbrev fields2 (out : Bytes) (p : Bytes × Bytes) :=
  field (field out p.1) p.2

private def Reemits {α : Type} (r : Reader α) (write : Bytes → α → Bytes)
    (cost : α → Nat) (fits : α → Prop) : Prop :=
  ∀ {s t : Cursor} {a : α}, r.run s = .ok (a,t) →
    t.input = s.input ∧ write (consumed s) a = consumed t ∧
    t.parts + cost a = s.parts ∧ fits a

private noncomputable abbrev wordField (out : Bytes) (n : Nat) := out ++ fixed 4 n

private theorem word_ok :
    Reemits number wordField (fun _ => 0) (fun _ => True) := by
  intro s t n ok
  simp only [number, StateT.run_bind, StateT.run_get, pure_bind] at ok
  split at ok <;> try contradiction
  rename_i room
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj ok)
  exact ⟨rfl, HistoryWire.word_prefix room, rfl, trivial⟩

private theorem count_ok (cap : Nat) :
    Reemits (count cap) wordField (fun _ => 0) (· ≤ cap) := by
  intro s t n ok
  rw [count, StateT.run_bind] at ok
  obtain ⟨⟨a, u⟩, first, last⟩ := Checked.bind_ok.mp ok
  dsimp only at last
  split at last <;> try contradiction
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj last)
  obtain ⟨input, bytes, parts, _⟩ := word_ok first
  exact ⟨input, bytes, parts, by assumption⟩

private theorem field_ok (cap : Nat) :
    Reemits (frame cap) field (fun _ => 0) (fun b => b.size ≤ cap) := by
  intro s t b ok
  rw [frame, StateT.run_bind] at ok
  obtain ⟨⟨n, u⟩, first, last⟩ := Checked.bind_ok.mp ok
  obtain ⟨input, bytes, parts, limit⟩ := count_ok cap first
  simp only [StateT.run_bind, StateT.run_get, pure_bind, ↓reduceIte] at last
  split at last <;> try contradiction
  split at last <;> try contradiction
  rename_i room
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj last)
  have size : (u.input.extract u.pos (u.pos + n)).size = n := by rw [ByteArray.size_extract]; omega
  refine ⟨input, ?_, parts, by dsimp only; rwa [size]⟩
  unfold wordField at bytes
  rw [field, size, bytes]
  exact (ByteArray.extract_eq_extract_append_extract u.pos (by omega) (by omega)).symm

variable {α : Type} {r : Reader α} {write : Bytes → α → Bytes}
  {cost : α → Nat} {fits : α → Prop}

private theorem loop_ok (item : Reemits r write cost fits)
    (indices : List Nat) {s t : Cursor} {acc out : List α}
    (ok : (forIn indices acc fun _ old => do
      let x ← r
      pure (ForInStep.yield (x :: old))).run s = .ok (out,t)) :
    ∃ xs : List α, out = xs.reverse ++ acc ∧ xs.length = indices.length ∧ t.input = s.input ∧
      xs.foldl write (consumed s) = consumed t ∧ t.parts + (xs.map cost).sum = s.parts ∧
      ∀ x ∈ xs, fits x := by
  induction indices generalizing s acc with
  | nil =>
    rw [List.forIn_nil] at ok
    obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj ok)
    exact ⟨[], rfl, rfl, rfl, rfl, rfl, by simp⟩
  | cons i is ih =>
    rw [List.forIn_cons, bind_assoc, StateT.run_bind] at ok
    obtain ⟨⟨a, u⟩, first, last⟩ := Checked.bind_ok.mp ok
    simp only [pure_bind] at last
    obtain ⟨input, bytes, parts, valid⟩ := item first
    obtain ⟨xs, eq, len, input', bytes', parts', valid'⟩ := ih (acc := a :: acc) last
    refine ⟨a :: xs, by simp [eq], by simp [len], input'.trans input, ?_, ?_, ?_⟩
    · rw [List.foldl_cons, bytes, bytes']
    · rw [List.map_cons, List.sum_cons]; omega
    · simpa only [List.forall_mem_cons] using And.intro valid valid'

private theorem many_ok (item : Reemits r write cost fits) (n : Nat) :
    Reemits (many n r) (fun out xs => xs.foldl write out) (fun xs => (xs.map cost).sum)
      (fun xs => xs.length = n ∧ ∀ x ∈ xs, fits x) := by
  intro s t xs ok
  simp only [many, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size,
    Nat.sub_zero, Nat.add_sub_cancel, Nat.div_one, StateT.run_bind] at ok
  obtain ⟨⟨acc, u⟩, loop, last⟩ := Checked.bind_ok.mp ok
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj last)
  obtain ⟨ys, eq, len, input, bytes, parts, valid⟩ := loop_ok item _ loop
  simp only [eq, List.append_nil, List.reverse_reverse]
  exact ⟨input, bytes, parts, by simpa using len, valid⟩

private theorem free_many (item : Reemits r write (fun _ => 0) fits) (n : Nat) :
    Reemits (many n r) (fun out xs => xs.foldl write out) (fun _ => 0)
      (fun xs => xs.length = n ∧ ∀ x ∈ xs, fits x) := by
  have zero (xs : List α) : (xs.map (fun _ => 0 : α → Nat)).sum = 0 := by
    induction xs <;> simp_all only [List.map_cons, List.map_nil, List.sum_cons,
      List.sum_nil, Nat.add_zero]
  intro s t xs ok
  simpa only [zero] using many_ok item n ok

private theorem step {β : Type} {k : α → Reader β} {s t : Cursor} {b : β}
    (item : Reemits r write cost fits) (ok : (r >>= k).run s = .ok (b,t)) :
    ∃ a u, u.input = s.input ∧ write (consumed s) a = consumed u ∧
      u.parts + cost a = s.parts ∧ fits a ∧ (k a).run u = .ok (b,t) := by
  rw [StateT.run_bind] at ok
  obtain ⟨⟨a, u⟩, first, last⟩ := Checked.bind_ok.mp ok
  obtain ⟨input, bytes, parts, valid⟩ := item first
  exact ⟨a, u, input, bytes, parts, valid, last⟩

private theorem lift_step {β : Type} {x : Check α} {k : α → Reader β} {s t : Cursor} {b : β}
    (ok : ((liftM x : Reader α) >>= k).run s = .ok (b,t)) :
    ∃ a, x = .ok a ∧ (k a).run s = .ok (b,t) := by
  cases x with
  | error => contradiction
  | ok a => exact ⟨a, rfl, ok⟩

private theorem pair_ok :
    Reemits (do return (← frame headerLimit, ← frame headerLimit)) fields2 (fun _ => 0)
      (fun p => p.1.size ≤ headerLimit ∧ p.2.size ≤ headerLimit) := by
  intro s t p ok
  obtain ⟨a, u, iu, ha, pu, sa, next⟩ := step (field_ok headerLimit) ok
  obtain ⟨b, v, iv, hb, pv, sb, done⟩ := step (field_ok headerLimit) next
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj done)
  exact ⟨iv.trans iu, by rw [fields2, ha, hb], pv.trans pu, sa, sb⟩

private noncomputable abbrev changeField (out : Bytes) (c : Attachments.Change) :=
  fields2 (out ++ fixed 4 c.1) c.2

private theorem change_ok :
    Reemits (do return (← number, ← frame headerLimit, ← frame headerLimit))
      changeField (fun _ => 0)
      (fun c => c.2.1.size ≤ headerLimit ∧ c.2.2.size ≤ headerLimit) := by
  intro s t c ok
  obtain ⟨n, u, iu, hn, pu, _, next⟩ := step word_ok ok
  unfold wordField at hn
  obtain ⟨a, v, iv, ha, pv, sa, next⟩ := step (field_ok headerLimit) next
  obtain ⟨b, z, iz, hb, pz, sb, done⟩ := step (field_ok headerLimit) next
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj done)
  exact ⟨iz.trans (iv.trans iu), by simp only [changeField, fields2, hn, ha, hb],
    pz.trans (pv.trans pu), sa, sb⟩

private noncomputable abbrev ballotField (out : Bytes) (b : LockedLog.Earlier) :=
  b.parts.foldl field (fields2 out (b.header,b.credential) ++ fixed 4 b.parts.length)

private theorem ballot_ok :
    Reemits ballot ballotField (fun b => b.parts.length)
      (fun b => b.header.size ≤ headerLimit ∧ b.credential.size ≤ headerLimit ∧
        b.parts.length ≤ 256 ∧ ∀ p ∈ b.parts, p.size ≤ BallotPart.maxBytes) := by
  intro s t b ok
  unfold ballot at ok
  obtain ⟨a, u, iu, ha, pu, sa, next⟩ := step (field_ok headerLimit) ok
  obtain ⟨c, v, iv, hc, pv, sc, next⟩ := step (field_ok headerLimit) next
  obtain ⟨n, z, iz, hn, pz, sn, next⟩ := step (count_ok 256) next
  unfold wordField at hn
  simp only [StateT.run_bind, StateT.run_get, pure_bind] at next
  split at next <;> try contradiction
  rename_i room
  simp only [StateT.run_bind, StateT.run_set, pure_bind] at next
  obtain ⟨⟨parts, q⟩, loop, done⟩ := Checked.bind_ok.mp next
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj done)
  obtain ⟨iq, hp, pq, len, fits⟩ := free_many (field_ok BallotPart.maxBytes) n loop
  refine ⟨iq.trans (iz.trans (iv.trans iu)), ?_, ?_, sa, sc, len.symm ▸ sn, fits⟩
  · simp only [ballotField, fields2, ha, hc, len, hn]
    exact hp
  · simp only [Nat.add_zero] at pu pv pz pq
    dsimp only
    omega

/-- Every accepted history is exactly the recorder's encoding and meets
    the producer theorem's full set of bounds, including alignment. -/
theorem encode_read {raw : Bytes} {x : AdmissionWire.Input}
    (ok : AdmissionWire.read raw = .ok x) : encode x = raw ∧ AdmissionBounded x := by
  unfold AdmissionWire.read at ok
  obtain ⟨_, small, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨⟨y, t⟩, parsed, done⟩ := Checked.bind_ok.mp ok
  have size := of_decide_eq_true (Checked.require_ok.mp small)
  have out : y = x := Checked.pure_ok.mp done
  subst x
  obtain ⟨magic, a, ia, ha, pa, _, next⟩ := step word_ok parsed
  split at next <;> try contradiction
  rename_i tag
  obtain ⟨leaves, b, ib, hb, pb, leafCap, next⟩ := step (count_ok 64) next
  obtain ⟨replacements, c, ic, hc, pc, _, next⟩ := step (count_ok 256) next
  obtain ⟨ballots, d, id, hd, pd, ballotCap, next⟩ := step (count_ok 256) next
  obtain ⟨body, e, ie, he, pe, _, next⟩ := step (field_ok DefinitionWire.maxBytes) next
  obtain ⟨rules, decoded, next⟩ := lift_step next
  split at next <;> try contradiction
  rename_i entries
  obtain ⟨roll, f, iF, hf, pf, ⟨nroll, rollCap⟩, next⟩ := step (free_many pair_ok leaves) next
  obtain ⟨changes, g, ig, hg, pg, ⟨nchanges, changeCap⟩, next⟩ :=
    step (free_many change_ok replacements) next
  obtain ⟨evidence, h, ih, hh, ph, ⟨nevidence, evidenceCap⟩, next⟩ :=
    step (many_ok ballot_ok ballots) next
  simp only [StateT.run_bind, StateT.run_get, pure_bind] at next
  split at next <;> try contradiction
  rename_i eof
  obtain ⟨rows, attached, result⟩ := lift_step next
  obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Except.ok.inj result)
  obtain ⟨matched, extracted⟩ := Attachments.attach_ok attached
  obtain ⟨nested, rulesCap⟩ := encodeRules_read decoded
  have encoded : encode ⟨rules, rows, roll, evidence⟩ = raw := by
    change evidence.foldl ballotField ((Attachments.extract rows).foldl changeField
      (roll.foldl fields2 (field ("SVA1".toUTF8 ++ fixed 4 roll.length ++
        fixed 4 (Attachments.extract rows).length ++ fixed 4 evidence.length) (encodeRules rules)))) = raw
    have head : "SVA1".toUTF8 = consumed a := by
      rw [← ha, wordField, eq_of_beq tag]
      simp [consumed]
      decide +kernel
    dsimp only [wordField] at hb hc hd hf hg hh
    rw [extracted, nroll, nchanges, nevidence, nested, head, hb, hc, hd, he, hf, hg, hh]
    rw [consumed, eq_of_beq eof, ByteArray.extract_zero_size, ih, ig, iF, ie, id, ic, ib, ia]
  refine ⟨encoded, by rw [encoded]; exact size, rulesCap, entries, matched,
    nroll.symm ▸ leafCap, rollCap, ?_, nevidence.symm ▸ ballotCap, ?_, evidenceCap⟩
  · dsimp only
    rw [extracted]
    exact changeCap
  · dsimp only at pa pb pc pd pe pf pg ph ⊢
    omega

/-- Characterize the exact domain and image of the SVA1 reader. -/
theorem read_admission_iff {raw : Bytes} {x : AdmissionWire.Input} :
    AdmissionWire.read raw = .ok x ↔ encode x = raw ∧ AdmissionBounded x := by
  refine ⟨encode_read, ?_⟩
  rintro ⟨rfl, bounds⟩
  exact read_encode bounds

end SafeVote.Format2.Recording

namespace SafeVote.Format2.AdmissionReport
open Profile
open Lean (Json toJson)

/-- A successful report uses the verified history whose canonical encoding
    is exactly the supplied packet, under the original mode and both pins. -/
theorem check_canonical {mode : UInt32} {definition election raw : Bytes} {text : String}
    (ok : check mode definition election raw = .ok text) :
    let kind := if mode == 0 then Definition.Mode.test else Definition.Mode.live
    ∃ pin code x, ∃ v : Checked kind pin code x,
      DefinitionReport.digest definition = .ok pin ∧ DefinitionReport.digest election = .ok code ∧
      Recording.encode x = raw ∧ Recording.AdmissionBounded x ∧
      verify kind pin code x = .ok v ∧
      let checkpoint := v.timeline.checkpoint.checkpoint
      text = (Json.mkObj [("root",toJson (Hash.Sha256.Hex.encode checkpoint.root)),
        ("size",toJson checkpoint.size), ("state",toJson v.timeline.view.ids.length),
        ("registrations",toJson v.index.roster.length), ("replacements",toJson v.changes.length),
        ("ballots",toJson (v.receipts.map receipt))]).compress := by
  unfold check at ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨pin, pinOk, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨code, codeOk, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨x, parsed, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨v, verified, output⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨bytes, bounds⟩ := Recording.encode_read parsed
  exact ⟨pin, code, x, v, pinOk, codeOk, bytes, bounds, verified,
    (Profile.Checked.pure_ok.mp output).symm⟩

end SafeVote.Format2.AdmissionReport
