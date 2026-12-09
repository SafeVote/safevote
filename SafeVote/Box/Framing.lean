import SafeVote.Box.Accept

/-! # What the digests commit to

The receipt message, each chain link and the close hash fields of fixed width.
This file shows that those framings are injective. Two different sets of
fields with the same digest are therefore two different inputs to SHA-256 with
the same output. Nothing here says that such inputs do not exist. -/

namespace SafeVote.Box
open Lean SafeVote.Profile

/-- Two different inputs with the same SHA-256 digest. -/
def Collision : Prop := ∃ x y : Bytes, x ≠ y ∧ sha x = sha y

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

/-- Equal digests under one label come from equal payloads or from a collision. -/
theorem hash_injective {label : String} {x y : Bytes} (h : hash label x = hash label y) :
    x = y ∨ Collision := by
  by_cases hxy : x = y
  · exact .inl hxy
  · refine .inr ⟨_, _, ?_, h⟩
    intro heq
    exact hxy (append_inj heq rfl).2

/-- The receipt message commits to the pin, the position, the time and the
    tracker: equal messages with different fields are a SHA-256 collision. -/
theorem message_injective {t₁ t₂ : Ticket} {e₁ e₂ : Election}
    (hpin : e₁.pin.size = e₂.pin.size) (hp₁ : t₁.position < 2 ^ 32)
    (hp₂ : t₂.position < 2 ^ 32) (ht₁ : t₁.time < 2 ^ 32) (ht₂ : t₂.time < 2 ^ 32)
    (h : t₁.message e₁ = t₂.message e₂) : (e₁.pin = e₂.pin ∧ t₁ = t₂) ∨ Collision := by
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
    (h₁ = h₂ ∧ m₁ = m₂) ∨ Collision := by
  rcases hash_injective h with heq | hc
  · exact .inl (append_inj heq hsize)
  · exact .inr hc

/-- The close commits to the pin, the number of admissions and the chain head. -/
theorem close_injective {b₁ b₂ : Board} (hpin : b₁.e.pin.size = b₂.e.pin.size)
    (hc₁ : b₁.count < 2 ^ 32) (hc₂ : b₂.count < 2 ^ 32) (h : b₁.close = b₂.close) :
    (b₁.e.pin = b₂.e.pin ∧ b₁.count = b₂.count ∧ b₁.head = b₂.head) ∨ Collision := by
  rcases hash_injective h with heq | hc
  · obtain ⟨h12, hhead⟩ := append_inj heq (by simp only [ByteArray.size_append, word_size, hpin])
    obtain ⟨hpins, hcount⟩ := append_inj h12 hpin
    exact .inl ⟨hpins, word_injective hc₁ hc₂ hcount, hhead⟩
  · exact .inr hc

/-- The tracker commits to the pin and to the compact encoding of the signed
    body `[voter, revision, contests]`. Whether two different bodies can share a
    compact encoding is a question about the JSON printer and is not settled here. -/
theorem tracker_injective {e₁ e₂ : Election} {j₁ j₂ : Json} {a₁ a₂ : Envelope}
    (hpin : e₁.pin.size = e₂.pin.size) (h₁ : envelope e₁ j₁ = .ok a₁)
    (h₂ : envelope e₂ j₂ = .ok a₂) (ht : a₁.tracker = a₂.tracker) :
    (e₁.pin = e₂.pin ∧ ∃ body₁ sig₁ body₂ sig₂, j₁ = .arr #[body₁, sig₁] ∧
      j₂ = .arr #[body₂, sig₂] ∧ body₁.compress = body₂.compress) ∨ Collision := by
  obtain ⟨v₁, r₁, cs₁, s₁, _, _, rfl, _, _, _, _, htr₁, _⟩ := envelope_ok h₁
  obtain ⟨v₂, r₂, cs₂, s₂, _, _, rfl, _, _, _, _, htr₂, _⟩ := envelope_ok h₂
  rw [htr₁, htr₂] at ht
  rcases hash_injective ht with heq | hc
  · obtain ⟨hpins, hbody⟩ := append_inj heq hpin
    exact .inl ⟨hpins, _, _, _, _, rfl, rfl, String.toByteArray_inj.mp hbody⟩
  · exact .inr hc

/-! ## The whole chain -/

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
    value and linked the same receipts in the same order, or SHA-256 collides. -/
theorem chain_injective {e₁ e₂ : Election} {s₁ s₂ : Bytes} (hpin : e₁.pin.size = e₂.pin.size)
    (hs₁ : s₁.size = 32) (hs₂ : s₂.size = 32) (xs ys : List Ticket)
    (hlen : xs.length = ys.length)
    (hx : ∀ t ∈ xs, t.position < 2 ^ 32 ∧ t.time < 2 ^ 32)
    (hy : ∀ t ∈ ys, t.position < 2 ^ 32 ∧ t.time < 2 ^ 32)
    (h : xs.foldl (fun acc t => hash "link" (acc ++ t.message e₁)) s₁ =
      ys.foldl (fun acc t => hash "link" (acc ++ t.message e₂)) s₂) :
    (s₁ = s₂ ∧ xs = ys) ∨ Collision := by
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
    have hx' := hx x (List.mem_append_right _ (List.mem_singleton_self _))
    have hy' := hy y (List.mem_append_right _ (List.mem_singleton_self _))
    rcases link_injective (by rw [chain_size e₁ s₁ hs₁, chain_size e₂ s₂ hs₂]) h with
      ⟨hprev, hmsg⟩ | hc
    · rcases message_injective hpin hx'.1 hy'.1 hx'.2 hy'.2 hmsg with ⟨_, hxy⟩ | hc
      · rcases ih ys (by simpa using hlen) (fun t ht => hx t (List.mem_append_left _ ht))
          (fun t ht => hy t (List.mem_append_left _ ht)) hprev with ⟨hs, hrest⟩ | hc
        · exact .inl ⟨hs, by rw [hrest, hxy]⟩
        · exact .inr hc
      · exact .inr hc
    · exact .inr hc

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
    same positions, times and trackers in the same order, or two of the hashed
    inputs are a SHA-256 collision. -/
theorem close_commits {pin₁ pin₂ : Bytes} {wanted₁ wanted₂ : Option Json}
    {header₁ header₂ : Json} {rows₁ rows₂ : List Json} {b₁ b₂ : Board}
    {keys₁ keys₂ : List Bytes} {casts₁ casts₂ : List Admission}
    (h₁ : Reached pin₁ wanted₁ header₁ rows₁ b₁ keys₁ casts₁)
    (h₂ : Reached pin₂ wanted₂ header₂ rows₂ b₂ keys₂ casts₂) (hclose : b₁.close = b₂.close) :
    (pin₁ = pin₂ ∧ casts₁.map (·.ticket) = casts₂.map (·.ticket)) ∨ Collision := by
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
      (ticket_bounds h₁) (ticket_bounds h₂) hhead with ⟨_, htickets⟩ | hc
    · exact .inl ⟨by rw [← hp₁, ← hp₂, hpin], htickets⟩
    · exact .inr hc
  · exact .inr hc

end SafeVote.Box
