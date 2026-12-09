import SafeVote.Box.Accept
import SafeVote.Profile.Quorum

/-! # What the digests commit to

The receipt message, each chain link, the close and the tracker hash a
fixed-width prefix of fields. This file shows that those framings are
injective. Two different sets of fields with the same digest are therefore two
different inputs to SHA-256 with the same output, and every theorem names the
inputs. Nothing here says that such inputs do not exist or are hard to find.
The last section combines this with the witness quorum. -/

namespace SafeVote.Box
open Lean SafeVote.Profile

/-- Two different inputs with the same SHA-256 digest. -/
def Collide (x y : Bytes) : Prop := x ≠ y ∧ sha x = sha y

/-- A collision between an input from the first list and one from the second. -/
def CollideIn (xs ys : List Bytes) : Prop := ∃ x ∈ xs, ∃ y ∈ ys, Collide x y

/-- The bytes that `hash` gives to SHA-256: the label, a zero byte and the payload. -/
def framed (label : String) (payload : Bytes) : Bytes :=
  ("SafeVote/box-1/" ++ label).toUTF8.push 0 ++ payload

theorem hash_framed (label : String) (payload : Bytes) :
    hash label payload = sha (framed label payload) := rfl

theorem sha_size (b : Bytes) : (sha b).size = 32 := (Hash.Sha256.sha256 b).size_eq

theorem hash_size (label : String) (payload : Bytes) : (hash label payload).size = 32 :=
  sha_size _

theorem word_size (n : Nat) : (word n).size = 4 := rfl

/-- Two concatenations that agree and are cut at the same place agree part by part. -/
theorem append_inj {a₁ a₂ b₁ b₂ : Bytes} (h : a₁ ++ b₁ = a₂ ++ b₂) (hsize : a₁.size = a₂.size) :
    a₁ = a₂ ∧ b₁ = b₂ := by
  have hdata : a₁.data.toList ++ b₁.data.toList = a₂.data.toList ++ b₂.data.toList := by
    rw [← Array.toList_append, ← Array.toList_append, ← ByteArray.data_append,
      ← ByteArray.data_append, h]
  have hlen : a₁.data.toList.length = a₂.data.toList.length := by
    rw [Array.length_toList, Array.length_toList, ByteArray.size_data, ByteArray.size_data, hsize]
  obtain ⟨ha, hb⟩ := List.append_inj hdata hlen
  exact ⟨ByteArray.ext (Array.toList_inj.mp ha), ByteArray.ext (Array.toList_inj.mp hb)⟩

theorem be32_injective {v w : UInt32} (h : ElectionGuard.be32 v = ElectionGuard.be32 w) :
    v = w := by
  have hlist := congrArg (fun b : ByteArray => b.data.toList) h
  simp only [ElectionGuard.be32, List.cons.injEq, and_true] at hlist
  obtain ⟨h0, h1, h2, h3⟩ := hlist
  have e0 := congrArg UInt8.toNat h0
  have e1 := congrArg UInt8.toNat h1
  have e2 := congrArg UInt8.toNat h2
  have e3 := congrArg UInt8.toNat h3
  simp only [UInt32.toNat_toUInt8, UInt32.toNat_shiftRight, Nat.shiftRight_eq_div_pow,
    UInt32.toNat_ofNat, Nat.reducePow, Nat.reduceMod] at e0 e1 e2 e3
  have hv := v.toNat_lt
  have hw := w.toNat_lt
  apply UInt32.toNat_inj.mp
  omega

/-- Below 2^32 the four-byte encoding of a number determines the number. -/
theorem word_injective {n m : Nat} (hn : n < 2 ^ 32) (hm : m < 2 ^ 32) (h : word n = word m) :
    n = m := by
  have hw := congrArg UInt32.toNat (be32_injective h)
  simp only [Nat.toUInt32_eq, UInt32.toNat_ofNat'] at hw
  omega

/-- Equal digests under one label come from equal payloads, or the two framed
    inputs are a collision. -/
theorem hash_injective {label : String} {x y : Bytes} (h : hash label x = hash label y) :
    x = y ∨ Collide (framed label x) (framed label y) := by
  by_cases hxy : x = y
  · exact .inl hxy
  · exact .inr ⟨fun heq => hxy (append_inj heq rfl).2, h⟩

/-- The input SHA-256 is given for a receipt message. -/
def Ticket.input (t : Ticket) (e : Election) : Bytes :=
  framed "accepted" (e.pin ++ word t.position ++ word t.time ++ t.tracker)

/-- The input SHA-256 is given for a close. -/
def Board.closeInput (b : Board) : Bytes := framed "close" (b.e.pin ++ word b.count ++ b.head)

/-- The receipt message commits to the pin, the position, the time and the
    tracker. Equal messages with different fields are a collision between the
    two message inputs. -/
theorem message_injective {t₁ t₂ : Ticket} {e₁ e₂ : Election}
    (hpin : e₁.pin.size = e₂.pin.size) (hp₁ : t₁.position < 2 ^ 32)
    (hp₂ : t₂.position < 2 ^ 32) (ht₁ : t₁.time < 2 ^ 32) (ht₂ : t₂.time < 2 ^ 32)
    (h : t₁.message e₁ = t₂.message e₂) :
    (e₁.pin = e₂.pin ∧ t₁ = t₂) ∨ Collide (t₁.input e₁) (t₂.input e₂) := by
  rcases hash_injective h with heq | hc
  · obtain ⟨h123, htracker⟩ := append_inj heq
      (by simp only [ByteArray.size_append, word_size, hpin])
    obtain ⟨h12, htime⟩ := append_inj h123 (by simp only [ByteArray.size_append, word_size, hpin])
    obtain ⟨hpins, hposition⟩ := append_inj h12 hpin
    exact .inl ⟨hpins, Ticket.eq_of_fields (word_injective hp₁ hp₂ hposition)
      (word_injective ht₁ ht₂ htime) htracker⟩
  · exact .inr hc

/-- One chain link commits to the previous head and to the receipt message. -/
theorem link_injective {h₁ h₂ m₁ m₂ : Bytes} (hsize : h₁.size = h₂.size)
    (h : hash "link" (h₁ ++ m₁) = hash "link" (h₂ ++ m₂)) :
    (h₁ = h₂ ∧ m₁ = m₂) ∨ Collide (framed "link" (h₁ ++ m₁)) (framed "link" (h₂ ++ m₂)) := by
  rcases hash_injective h with heq | hc
  · exact .inl (append_inj heq hsize)
  · exact .inr hc

/-- The close commits to the pin, the number of admissions and the chain head. -/
theorem close_injective {b₁ b₂ : Board} (hpin : b₁.e.pin.size = b₂.e.pin.size)
    (hc₁ : b₁.count < 2 ^ 32) (hc₂ : b₂.count < 2 ^ 32) (h : b₁.close = b₂.close) :
    (b₁.e.pin = b₂.e.pin ∧ b₁.count = b₂.count ∧ b₁.head = b₂.head) ∨
      Collide b₁.closeInput b₂.closeInput := by
  rcases hash_injective h with heq | hc
  · obtain ⟨h12, hhead⟩ := append_inj heq (by simp only [ByteArray.size_append, word_size, hpin])
    obtain ⟨hpins, hcount⟩ := append_inj h12 hpin
    exact .inl ⟨hpins, word_injective hc₁ hc₂ hcount, hhead⟩
  · exact .inr hc

/-- The tracker commits to the pin and to the compact encoding of the signed
    body `[voter, revision, contests]`. Two accepted envelopes with the same
    tracker have the same pin and bodies with the same compact encoding, or
    the two tracker inputs are a collision. -/
theorem tracker_injective {e₁ e₂ : Election} {j₁ j₂ : Json} {a₁ a₂ : Envelope}
    (hpin : e₁.pin.size = e₂.pin.size) (h₁ : envelope e₁ j₁ = .ok a₁)
    (h₂ : envelope e₂ j₂ = .ok a₂) (ht : a₁.tracker = a₂.tracker) :
    ∃ body₁ sig₁ body₂ sig₂, j₁ = .arr #[body₁, sig₁] ∧ j₂ = .arr #[body₂, sig₂] ∧
      ((e₁.pin = e₂.pin ∧ body₁.compress = body₂.compress) ∨
        Collide (framed "cast" (e₁.pin ++ body₁.compress.toUTF8))
          (framed "cast" (e₂.pin ++ body₂.compress.toUTF8))) := by
  obtain ⟨v₁, r₁, cs₁, s₁, _, _, rfl, _, _, _, _, htr₁, _⟩ := envelope_ok h₁
  obtain ⟨v₂, r₂, cs₂, s₂, _, _, rfl, _, _, _, _, htr₂, _⟩ := envelope_ok h₂
  rw [htr₁, htr₂] at ht
  refine ⟨_, _, _, _, rfl, rfl, ?_⟩
  rcases hash_injective ht with heq | hc
  · obtain ⟨hpins, hbody⟩ := append_inj heq hpin
    exact .inl ⟨hpins, String.toByteArray_inj.mp hbody⟩
  · exact .inr hc

/-- Two accepted envelopes with the same tracker carry the same revision, or
    their signed bodies differ and have the same compact encoding, or the two
    tracker inputs are a collision. Lean's JSON printer is opaque to the
    kernel, so the middle case cannot be excluded here. -/
theorem tracker_revision {e₁ e₂ : Election} {j₁ j₂ : Json} {a₁ a₂ : Envelope}
    (hpin : e₁.pin.size = e₂.pin.size) (h₁ : envelope e₁ j₁ = .ok a₁)
    (h₂ : envelope e₂ j₂ = .ok a₂) (ht : a₁.tracker = a₂.tracker) :
    ∃ body₁ sig₁ body₂ sig₂, j₁ = .arr #[body₁, sig₁] ∧ j₂ = .arr #[body₂, sig₂] ∧
      (a₁.revision = a₂.revision ∨ (body₁ ≠ body₂ ∧ body₁.compress = body₂.compress) ∨
        Collide (framed "cast" (e₁.pin ++ body₁.compress.toUTF8))
          (framed "cast" (e₂.pin ++ body₂.compress.toUTF8))) := by
  obtain ⟨v₁, r₁, cs₁, s₁, _, _, rfl, _, _, hr₁, _, htr₁, _⟩ := envelope_ok h₁
  obtain ⟨v₂, r₂, cs₂, s₂, _, _, rfl, _, _, hr₂, _, htr₂, _⟩ := envelope_ok h₂
  rw [htr₁, htr₂] at ht
  refine ⟨_, _, _, _, rfl, rfl, ?_⟩
  rcases hash_injective ht with heq | hc
  · have hbody := String.toByteArray_inj.mp (append_inj heq hpin).2
    by_cases hsame : Json.arr #[v₁, r₁, .arr cs₁] = Json.arr #[v₂, r₂, .arr cs₂]
    · left
      have hr : r₁ = r₂ := by
        simp only [Json.arr.injEq, Array.mk.injEq, List.cons.injEq] at hsame
        exact hsame.2.1
      rw [hr, hr₂] at hr₁
      exact (Except.ok.inj hr₁).symm
    · exact .inr (.inl ⟨hsame, hbody⟩)
  · exact .inr (.inr hc)

/-! ## The whole chain -/

/-- Every input given to SHA-256 while chaining these receipts from `head`:
    for each receipt its message input and then its link input. -/
def chainInputs (e : Election) : Bytes → List Ticket → List Bytes
  | _, [] => []
  | head, t :: ts =>
    t.input e :: framed "link" (head ++ t.message e) ::
      chainInputs e (hash "link" (head ++ t.message e)) ts

/-- Every input given to SHA-256 when the close of a board is recomputed from
    its admitted receipts: the close input, then the chain inputs. -/
def closeInputs (pin : Bytes) (b : Board) (casts : List Admission) : List Bytes :=
  b.closeInput :: chainInputs b.e (hash "start" pin) (casts.map (·.ticket))

private theorem chainInputs_append (e : Election) (head : Bytes) (ts : List Ticket) (t : Ticket) :
    chainInputs e head (ts ++ [t]) = chainInputs e head ts ++ [t.input e, framed "link"
      (ts.foldl (fun acc t => hash "link" (acc ++ t.message e)) head ++ t.message e)] := by
  induction ts generalizing head with
  | nil => rfl
  | cons x xs ih =>
    simp only [List.cons_append, chainInputs, List.foldl_cons, List.cons.injEq, true_and]
    exact ih _

private theorem exists_snoc {α : Type} (l : List α) (h : l ≠ []) : ∃ l' a, l = l' ++ [a] := by
  induction l using snoc_induction with
  | nil => exact absurd rfl h
  | snoc l a _ => exact ⟨l, a, rfl⟩

private theorem chain_size (e : Election) (s : Bytes) (hs : s.size = 32) (ts : List Ticket) :
    (ts.foldl (fun acc t => hash "link" (acc ++ t.message e)) s).size = 32 := by
  induction ts using snoc_induction with
  | nil => exact hs
  | snoc ts t _ =>
    rw [List.foldl_append]
    exact hash_size _ _

/-- Two chains of the same length with the same head started from the same
    value and linked the same receipts in the same order, or an input hashed
    for the first chain collides with one hashed for the second. -/
theorem chain_injective {e₁ e₂ : Election} {s₁ s₂ : Bytes} (hpin : e₁.pin.size = e₂.pin.size)
    (hs₁ : s₁.size = 32) (hs₂ : s₂.size = 32) (xs ys : List Ticket)
    (hlen : xs.length = ys.length)
    (hx : ∀ t ∈ xs, t.position < 2 ^ 32 ∧ t.time < 2 ^ 32)
    (hy : ∀ t ∈ ys, t.position < 2 ^ 32 ∧ t.time < 2 ^ 32)
    (h : xs.foldl (fun acc t => hash "link" (acc ++ t.message e₁)) s₁ =
      ys.foldl (fun acc t => hash "link" (acc ++ t.message e₂)) s₂) :
    (s₁ = s₂ ∧ xs = ys) ∨ CollideIn (chainInputs e₁ s₁ xs) (chainInputs e₂ s₂ ys) := by
  induction xs using snoc_induction generalizing ys with
  | nil =>
    have hys : ys = [] := List.length_eq_zero_iff.mp hlen.symm
    subst hys
    exact .inl ⟨h, rfl⟩
  | snoc xs x ih =>
    have hne : ys ≠ [] := by
      intro hnil
      rw [hnil, List.length_append] at hlen
      simp at hlen
    obtain ⟨ys, y, rfl⟩ := exists_snoc ys hne
    rw [List.foldl_append, List.foldl_append] at h
    simp only [List.foldl_cons, List.foldl_nil] at h
    rw [chainInputs_append, chainInputs_append]
    have hx' := hx x (List.mem_append_right _ (List.mem_singleton_self _))
    have hy' := hy y (List.mem_append_right _ (List.mem_singleton_self _))
    rcases link_injective (by rw [chain_size e₁ s₁ hs₁, chain_size e₂ s₂ hs₂]) h with
      ⟨hprev, hmsg⟩ | hc
    · rcases message_injective hpin hx'.1 hy'.1 hx'.2 hy'.2 hmsg with ⟨_, hxy⟩ | hc
      · rcases ih ys (by simpa using hlen) (fun t ht => hx t (List.mem_append_left _ ht))
          (fun t ht => hy t (List.mem_append_left _ ht)) hprev with ⟨hs, hrest⟩ | ⟨a, ha, b, hb, hc⟩
        · exact .inl ⟨hs, by rw [hrest, hxy]⟩
        · exact .inr ⟨a, List.mem_append_left _ ha, b, List.mem_append_left _ hb, hc⟩
      · exact .inr ⟨_, List.mem_append_right _ (List.mem_cons_self ..), _,
          List.mem_append_right _ (List.mem_cons_self ..), hc⟩
    · exact .inr ⟨_, List.mem_append_right _ (List.mem_cons_of_mem _ (List.mem_singleton_self _)),
        _, List.mem_append_right _ (List.mem_cons_of_mem _ (List.mem_singleton_self _)), hc⟩

private theorem chain_tickets (e : Election) (s : Bytes) (casts : List Admission) :
    casts.foldl (fun acc c => hash "link" (acc ++ c.ticket.message e)) s =
      (casts.map (·.ticket)).foldl (fun acc t => hash "link" (acc ++ t.message e)) s := by
  induction casts generalizing s with
  | nil => rfl
  | cons c cs ih =>
    simp only [List.foldl_cons, List.map_cons]
    exact ih _

private theorem ticket_bounds {pin : Bytes} {wanted : Option Json} {header : Json}
    {rows : List Json} {b : Board} {keys : List Bytes} {casts : List Admission}
    (h : Reached pin wanted header rows b keys casts) :
    ∀ t ∈ casts.map (·.ticket), t.position < 2 ^ 32 ∧ t.time < 2 ^ 32 := by
  intro t ht
  obtain ⟨c, hc, rfl⟩ := List.mem_map.mp ht
  obtain ⟨⟨receipt, hreceipt⟩, -⟩ := admission_checked h hc
  obtain ⟨_, slot, time, _, _, _, _, hslot, htime, -⟩ := ticket_ok hreceipt
  exact ⟨uint_lt hslot, uint_lt htime⟩

private theorem pin_size {pin : Bytes} {wanted : Option Json} {header : Json}
    {rows : List Json} {b : Board} {keys : List Bytes} {casts : List Admission}
    (h : Reached pin wanted header rows b keys casts) : b.e.pin = pin ∧ pin.size = 32 := by
  obtain ⟨config, -, -, hdigest, hpin⟩ := reached_election h
  exact ⟨hpin, by rw [← hdigest]; exact hash_size _ _⟩

/-- The close commits to the whole list of admitted receipts. Two reachable
    boards with the same close have the same pin and admitted receipts with the
    same positions, times and trackers in the same order, or an input hashed
    for the first close collides with one hashed for the second. -/
theorem close_commits {pin₁ pin₂ : Bytes} {wanted₁ wanted₂ : Option Json}
    {header₁ header₂ : Json} {rows₁ rows₂ : List Json} {b₁ b₂ : Board}
    {keys₁ keys₂ : List Bytes} {casts₁ casts₂ : List Admission}
    (h₁ : Reached pin₁ wanted₁ header₁ rows₁ b₁ keys₁ casts₁)
    (h₂ : Reached pin₂ wanted₂ header₂ rows₂ b₂ keys₂ casts₂) (hclose : b₁.close = b₂.close) :
    (pin₁ = pin₂ ∧ casts₁.map (·.ticket) = casts₂.map (·.ticket)) ∨
      CollideIn (closeInputs pin₁ b₁ casts₁) (closeInputs pin₂ b₂ casts₂) := by
  obtain ⟨hp₁, hsize₁⟩ := pin_size h₁
  obtain ⟨hp₂, hsize₂⟩ := pin_size h₂
  obtain ⟨hcount₁, hsmall₁⟩ := admissions_counted h₁
  obtain ⟨hcount₂, hsmall₂⟩ := admissions_counted h₂
  have hpins : b₁.e.pin.size = b₂.e.pin.size := by rw [hp₁, hp₂, hsize₁, hsize₂]
  rcases close_injective hpins (by rw [hcount₁]; exact hsmall₁) (by rw [hcount₂]; exact hsmall₂)
    hclose with ⟨hpin, hcount, hhead⟩ | hc
  · rw [chain_head h₁, chain_head h₂, chain_tickets, chain_tickets] at hhead
    have hlen : (casts₁.map (·.ticket)).length = (casts₂.map (·.ticket)).length := by
      rw [List.length_map, List.length_map, ← hcount₁, ← hcount₂, hcount]
    rcases chain_injective (e₁ := b₁.e) (e₂ := b₂.e) (s₁ := hash "start" pin₁)
      (s₂ := hash "start" pin₂) hpins (hash_size "start" pin₁) (hash_size "start" pin₂)
      (casts₁.map (·.ticket)) (casts₂.map (·.ticket)) hlen
      (ticket_bounds h₁) (ticket_bounds h₂) hhead with ⟨_, htickets⟩ | ⟨a, ha, b, hb, hc⟩
    · exact .inl ⟨by rw [← hp₁, ← hp₂, hpin], htickets⟩
    · exact .inr ⟨a, List.mem_cons_of_mem _ ha, b, List.mem_cons_of_mem _ hb, hc⟩
  · exact .inr ⟨_, List.mem_cons_self .., _, List.mem_cons_self .., hc⟩

/-! ## Two closes for one election -/

/-- Two boards reached under the same pin and header check against the same
    election. If a witness quorum signed the close of each, two different
    witness positions hold keys with a valid signature on both closes. -/
theorem closes_share_witnesses {pin : Bytes} {wanted₁ wanted₂ : Option Json} {header : Json}
    {rows₁ rows₂ : List Json} {b₁ b₂ : Board} {keys₁ keys₂ : List Bytes}
    {casts₁ casts₂ : List Admission} {sigs₁ sigs₂ : List Signature}
    (h₁ : Reached pin wanted₁ header rows₁ b₁ keys₁ casts₁)
    (h₂ : Reached pin wanted₂ header rows₂ b₂ keys₂ casts₂)
    (hq₁ : quorum b₁.e.witnesses b₁.close sigs₁ = true)
    (hq₂ : quorum b₂.e.witnesses b₂.close sigs₂ = true) :
    b₁.e = b₂.e ∧ ∃ i j : Nat, i ≠ j ∧ ∀ k : Nat, k = i ∨ k = j → ∃ key sig₁ sig₂,
      b₁.e.witnesses[k]? = some key ∧ signatureOK key b₁.close sig₁ = true ∧
      signatureOK key b₂.close sig₂ = true := by
  obtain ⟨config₁, hheader₁, he₁, -, -⟩ := reached_election h₁
  obtain ⟨config₂, hheader₂, he₂, -, -⟩ := reached_election h₂
  have hconfig : config₁ = config₂ := by
    have hboth := hheader₁.symm.trans hheader₂
    simp only [Json.arr.injEq, Array.mk.injEq, List.cons.injEq, and_true, true_and] at hboth
    exact hboth
  subst hconfig
  have he : b₁.e = b₂.e := Except.ok.inj (he₁.symm.trans he₂)
  refine ⟨he, ?_⟩
  rw [← he] at hq₂
  exact quorum_intersect (election_ok he₁).2.2.1 hq₁ hq₂

/-- Two boards for one election whose admitted receipts differ have different
    closes, or an input hashed for one close collides with one hashed for the
    other. If a quorum signed each close, two witnesses signed two different
    closes. -/
theorem conflicting_closes {pin : Bytes} {wanted₁ wanted₂ : Option Json} {header : Json}
    {rows₁ rows₂ : List Json} {b₁ b₂ : Board} {keys₁ keys₂ : List Bytes}
    {casts₁ casts₂ : List Admission} {sigs₁ sigs₂ : List Signature}
    (h₁ : Reached pin wanted₁ header rows₁ b₁ keys₁ casts₁)
    (h₂ : Reached pin wanted₂ header rows₂ b₂ keys₂ casts₂)
    (hq₁ : quorum b₁.e.witnesses b₁.close sigs₁ = true)
    (hq₂ : quorum b₂.e.witnesses b₂.close sigs₂ = true)
    (hdiff : casts₁.map (·.ticket) ≠ casts₂.map (·.ticket)) :
    (b₁.close ≠ b₂.close ∧ ∃ i j : Nat, i ≠ j ∧ ∀ k : Nat, k = i ∨ k = j → ∃ key sig₁ sig₂,
      b₁.e.witnesses[k]? = some key ∧ signatureOK key b₁.close sig₁ = true ∧
      signatureOK key b₂.close sig₂ = true) ∨
      CollideIn (closeInputs pin b₁ casts₁) (closeInputs pin b₂ casts₂) := by
  by_cases hclose : b₁.close = b₂.close
  · rcases close_commits h₁ h₂ hclose with ⟨_, hsame⟩ | hc
    · exact absurd hsame hdiff
    · exact .inr hc
  · exact .inl ⟨hclose, (closes_share_witnesses h₁ h₂ hq₁ hq₂).2⟩

end SafeVote.Box
