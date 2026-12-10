import SafeVote.Box.Seal
import SafeVote.Box.Completeness

/-! The encryption and proof carried by a contest prepared by `Seal.contest`. -/

namespace SafeVote.Box.Seal
open Lean SafeVote.Profile SafeVote.Wire.ProfileWire

/-- Under the checked key, an encryption of one gives the verifier the
    commitment the prover hashed. The statement binds the scope and the
    exact bytes of the selections. -/
private theorem contestResponse_accepted {key : Nat} (hkey : member key = true)
    (statement : Bytes) (nonce witness : Nat) {votes : List Cipher}
    (h : product votes = encryption key nonce true) :
    ContestProof key statement votes (contestResponse key statement nonce witness) := by
  refine ⟨response_valid.mpr ⟨Nat.mod_lt _ q_pos, Nat.mod_lt _ q_pos⟩, ?_⟩
  rw [h, encryption_true]
  let c := num (hash "one" (statement ++ (point (power g witness) ++ point (power key witness)))) % q
  have correct (a : Nat) : commitments g key (power g nonce) (power key nonce)
      ⟨a, (witness + q - a * nonce % q) % q⟩ =
      point (power g witness) ++ point (power key witness) :=
    int4096_laws.honest_commitments g_member hkey nonce witness a
  have hc : commitments g key (power g nonce) (power key nonce)
      (contestResponse key statement nonce witness) =
      point (power g witness) ++ point (power key witness) := correct c
  change c = num (hash "one" (statement ++ commitments g key (power g nonce)
    (mul (mul (power key nonce) g) (power g (q - 1))) (contestResponse key statement nonce witness))) % q
  rw [mul_assoc, mul_comm g, g_inverse, mul_one (power_lt _ _), hc]

/- For the product law, record the plaintext and nonce of each selection. -/
private def parts (mark index : Nat) : List SelectionCoins → List (Nat × Nat)
  | [] => []
  | coin :: rest =>
    (coin.nonce, if mark == index then 1 else 0) :: parts mark (index + 1) rest

private theorem parts_values (mark index : Nat) (coins : List SelectionCoins) :
    ((parts mark index coins).map (·.1)).sum = (coins.map (·.nonce)).sum ∧
    ((parts mark index coins).map (·.2)).sum =
      (if index ≤ mark ∧ mark < index + coins.length then 1 else 0) := by
  induction coins generalizing index with
  | nil => simp [parts]
  | cons coin rest ih =>
    obtain ⟨hn, hm⟩ := ih (index + 1)
    simp only [parts, List.map_cons, List.sum_cons, hn, hm, List.length_cons, true_and,
      beq_iff_eq]
    split <;> split <;> split <;> omega

private theorem selections_ok {key : Nat} (hkey : member key = true) {scope : Bytes}
    {mark index : Nat} {coins : List SelectionCoins} {bits : List Ballot}
    (h : selections key scope mark index coins = .ok bits) :
    bits.map Ballot.ct = (parts mark index coins).map (fun x => lifted key x.1 x.2) ∧
    bits.length = coins.length ∧
    ∀ i b, bits[i]? = some b →
      ∃ draw, coins[i]? = some draw ∧
      b.ct = encryption key draw.nonce (mark == index + i) ∧
      bitOK (hash "selection" (scope ++ word (index + i))) key b = true := by
  induction coins generalizing index bits with
  | nil =>
    simp only [selections, selectionsUsing, pure_ok] at h
    subst bits
    simp [parts]
  | cons coin rest ih =>
    simp only [selections, selectionsUsing, bind_ok, pure_ok] at h
    obtain ⟨_, _, bit, hb, tail, ht, rfl⟩ := h
    obtain ⟨hct, hok⟩ := prepare_accepted hkey hb
    obtain ⟨htail, hlen, hrest⟩ := ih ht
    constructor
    · simp only [parts, List.map_cons, hct, encryption_lifted, htail]
    · refine ⟨by simp only [List.length_cons, hlen], ?_⟩
      intro i b hi
      cases i with
      | zero =>
        simp only [List.getElem?_cons_zero, Option.some.injEq] at hi
        subst b
        exact ⟨coin, rfl, hct, hok⟩
      | succ i =>
        rw [show index + i.succ = index + 1 + i by omega]
        exact hrest i b hi

/-- The exact JSON value and proofs returned for one contest. Every selection is
    accepted at its own position and encrypts the indicator of the chosen
    index. Their product encrypts one and the contest proof binds that
    product to the encoded vector. -/
theorem contest_accepted {key : Nat} (hkey : member key = true)
    {scope : Bytes} {width mark : Nat} {coins : ContestCoins} {out : Json}
    (h : contest key scope width mark coins = .ok out) :
    ∃ (bits : List Ballot) (proof : Response),
      let encoded := Json.arr (bits.map ballotJson).toArray
      out = .arr #[encoded, responseJson proof] ∧
      bits.length = width ∧
      (∀ i b, bits[i]? = some b →
        ∃ draw, coins.selections[i]? = some draw ∧
        b.ct = encryption key draw.nonce (mark == i) ∧
        bitOK (hash "selection" (scope ++ word i)) key b = true) ∧
      product (bits.map Ballot.ct) = encryption key (coins.selections.map (·.nonce)).sum true ∧
      ContestProof key (scope ++ digest "vector" encoded) (bits.map Ballot.ct) proof := by
  simp only [contest, contestUsing, bind_ok, require_ok, pure_ok, Bool.and_eq_true, decide_eq_true_eq,
    beq_iff_eq] at h
  obtain ⟨_, hm, _, ⟨⟨hw, _⟩, _⟩, bits, hb, rfl⟩ := h
  obtain ⟨hbits, hlen, hvalid⟩ := selections_ok hkey hb
  have hp : product (bits.map Ballot.ct) =
      encryption key (coins.selections.map (·.nonce)).sum true := by
    obtain ⟨hn, hone⟩ := parts_values mark 0 coins.selections
    rw [hbits, product_lifted hkey, hn, hone, ite_eq_left (by omega), encryption_lifted]
    rfl
  refine ⟨bits, _, rfl, hlen.trans hw, ?_, hp, contestResponse_accepted hkey _ _ _ hp⟩
  simpa only [Nat.zero_add] using hvalid

/-- Success relates the ciphertexts obtained by checking the supplied body
    to the claimed choice at every position, including the implicit blank.
    Both dimensions are exact, so neither zip can silently truncate evidence. -/
theorem challenge_ok {e : Election} {body : Json} {marks : List Nat}
    {openings : List (List Nat)} (h : challenge e body marks openings = .ok ()) :
    marks.length = e.widths.length ∧ openings.map List.length = e.widths ∧
    (∀ row ∈ marks.zip openings, row.1 < row.2.length) ∧
    (∀ nonce ∈ openings.flatten, 0 < nonce ∧ nonce < q) ∧
    checkedVotes e body = .ok ((marks.zip openings).flatMap fun (mark, nonces) =>
      nonces.zipIdx.map fun (nonce, index) => encryption e.key nonce (mark == index)) := by
  simp only [challenge, bind_ok, require_ok, Bool.and_eq_true, beq_iff_eq,
    List.all_eq_true, decide_eq_true_eq] at h
  obtain ⟨votes, checked, _, ⟨hm, ho⟩, _, hb, _, hr, rfl⟩ := h
  exact ⟨hm, ho, hb, hr, checked⟩

end SafeVote.Box.Seal
