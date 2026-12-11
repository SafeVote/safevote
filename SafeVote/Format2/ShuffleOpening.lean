import SafeVote.Format2.ReviewedGuardians

/-! # Opening complete rows after a verifiable shuffle

The integer profile encrypts a mark or text word as a lifted ElGamal ciphertext.
A mixer permutes whole rows and multiplies each cell by a fresh encryption of
zero. The theorem below takes those witnesses as hypotheses. At the other end
it uses the registered guardian keys, threshold equations and an opening below
the group order to recover each originally encrypted number. -/
namespace SafeVote.Format2.ShuffleOpening
open Profile

abbrev Cell := Bytes × Bytes
abbrev Rows := List (List Cell)

def decode (cell : Cell) : Cipher := ⟨num cell.1, num cell.2⟩

def encode (ct : Cipher) : Cell := (point ct.a, point ct.b)

private theorem decode_encode {ct : Cipher} (h : int4096.InGroup ct) :
    decode (encode ct) = ct := by
  obtain ⟨a, b⟩ := ct
  obtain ⟨ha, hb⟩ := h
  change member a = true at ha
  change member b = true at hb
  change Cipher.mk (num (fixed 512 a)) (num (fixed 512 b)) = _
  rw [num_fixed (Nat.lt_trans (member_iff.mp ha).2.1 p_fits),
      num_fixed (Nat.lt_trans (member_iff.mp hb).2.1 p_fits)]

/-- A bounded plaintext and its lift in the canonical wire encoding. -/
def Encrypts (key : Nat) (cell : Cell) (m : Nat) : Prop :=
  m < q ∧ ∃ r, cell = encode (int4096.lifted key r m)

/-- Both coordinates use the same per-cell mask. Other cells can use their own masks. -/
def Reencrypts (key : Nat) (before after : Cell) : Prop :=
  ∃ s, s < q ∧ after = encode (int4096.times (decode before) (int4096.lifted key s 0))

theorem reencrypts_preserves {key m : Nat} {before after : Cell} (valid : member key = true)
    (original : Encrypts key before m) (refresh : Reencrypts key before after) :
    Encrypts key after m := by
  obtain ⟨bound, r, rfl⟩ := original
  obtain ⟨s, _, rfl⟩ := refresh
  refine ⟨bound, r + s, ?_⟩
  rw [decode_encode (int4096_laws.lifted_inGroup valid r m),
      int4096_laws.lifted_times valid r m s 0, Nat.add_zero]

/-- Relate positions in two lists with matching lengths, including repeated values. -/
inductive Aligned (r : α → β → Prop) : List α → List β → Prop where
  | nil : Aligned r [] []
  | cons : r a b → Aligned r as bs → Aligned r (a :: as) (b :: bs)

private theorem transfer {r : α → β → Prop} {s : α → γ → Prop} {t : γ → β → Prop}
    (lift : ∀ a b c, r a b → s a c → t c b) {as : List α} {bs : List β} {cs : List γ}
    (left : Aligned r as bs) (right : Aligned s as cs) : Aligned t cs bs := by
  induction left generalizing cs with
  | nil => cases right; exact .nil
  | cons rel tail ih =>
    cases right with
    | cons rel' tail' => exact .cons (lift _ _ _ rel rel') (ih tail')

private theorem unique {r s : α → β → Prop} (agree : ∀ a b c, r a b → s a c → c = b)
    {as : List α} {bs cs : List β} (left : Aligned r as bs) (right : Aligned s as cs) :
    cs = bs := by
  induction left generalizing cs with
  | nil => cases right; rfl
  | cons rel tail ih =>
    cases right with
    | cons rel' tail' => rw [agree _ _ _ rel rel', ih tail']

private theorem permute {r : α → β → Prop} {as as' : List α} {bs : List β}
    (perm : as.Perm as') (aligned : Aligned r as bs) :
    ∃ bs', bs.Perm bs' ∧ Aligned r as' bs' := by
  induction perm generalizing bs with
  | nil => cases aligned; exact ⟨[], .nil, .nil⟩
  | cons _ _ ih =>
    cases aligned with
    | cons h t => obtain ⟨bs', p, ht⟩ := ih t; exact ⟨_ :: bs', .cons _ p, .cons h ht⟩
  | swap =>
    cases aligned with
    | cons h t =>
      cases t with
      | cons h' t' => exact ⟨_, .swap _ _ _, .cons h' (.cons h t')⟩
  | trans _ _ ih₁ ih₂ =>
    obtain ⟨middle, p₁, hw⟩ := ih₁ aligned
    obtain ⟨last, p₂, hv⟩ := ih₂ hw
    exact ⟨last, p₁.trans p₂, hv⟩

/-- A single permutation reorders all columns of a row together. -/
def Stage (key : Nat) (before after : Rows) : Prop :=
  ∃ ordered, before.Perm ordered ∧ Aligned (Aligned (Reencrypts key)) ordered after

/-- Each entry in the list is the output matrix of one successive mixer. -/
inductive Stages (key : Nat) : Rows → List Rows → Rows → Prop where
  | nil (rows) : Stages key rows [] rows
  | cons : Stage key before next → Stages key next later last →
      Stages key before (next :: later) last

abbrev EncryptedRows (key : Nat) := Aligned (Aligned (Encrypts key))

theorem stages_preserve {key : Nat} (valid : member key = true)
    {before last : Rows} {later : List Rows} {plain : List (List Nat)}
    (chain : Stages key before later last) (initial : EncryptedRows key before plain) :
    ∃ finalPlain, plain.Perm finalPlain ∧ EncryptedRows key last finalPlain := by
  induction chain generalizing plain with
  | nil => exact ⟨plain, .refl _, initial⟩
  | cons stage _ ih =>
    obtain ⟨ordered, shuffle, refresh⟩ := stage
    obtain ⟨middle, p, aligned⟩ := permute shuffle initial
    have cellStep (a : Cell) (b : Nat) (c : Cell) (h : Encrypts key a b)
        (hs : Reencrypts key a c) := reencrypts_preserves valid h hs
    have rowStep (a : List Cell) (b : List Nat) (c : List Cell)
        (h : Aligned (Encrypts key) a b) (hs : Aligned (Reencrypts key) a c) :=
      transfer cellStep h hs
    have transported := transfer rowStep aligned refresh
    obtain ⟨finalPlain, tail, finalRows⟩ := ih transported
    exact ⟨finalPlain, p.trans tail, finalRows⟩

/-- A quorum opens this cell to a bounded number. Each factor must have the same
    discrete logarithm relative to the first ciphertext component as its
    registered share key has relative to the generator. -/
def Opens (keys : ElectionContext.Keys) (threshold : Nat) (cell : Cell) (n : Nat) : Prop :=
  n < q ∧ ∃ quorum factors : List Nat,
    quorum.length = threshold ∧ quorum.Nodup ∧
    (∀ i ∈ quorum, 1 ≤ i ∧ i ≤ keys.count.toNat) ∧
    factors.length = quorum.length ∧
    (∀ entry ∈ quorum.zip factors, ∃ registered,
      keys.shares[entry.1 - 1]? = some registered ∧
      int4096.SameLog g (decode cell).a registered entry.2) ∧
    mul (int4096.recombine (int4096.weights quorum) factors) (power g n) = (decode cell).b

theorem opening_recovers {keys : ElectionContext.Keys} {threshold m n : Nat} {cell : Cell}
    (certified : CeremonyKeys.ShareKeys keys threshold)
    (encrypted : Encrypts keys.joint cell m) (opened : Opens keys threshold cell n) : n = m := by
  obtain ⟨hm, r, rfl⟩ := encrypted
  obtain ⟨hn, quorum, factors, hlen, distinct, indices, size, shares, equation⟩ := opened
  obtain ⟨rest, degree, members, registeredAt⟩ := certified
  rw [decode_encode (int4096_laws.lifted_inGroup (key := keys.joint) keys.member r m)] at shares equation
  have countBound : keys.count.toNat < q :=
    Nat.lt_trans keys.count.toNat_lt (by rw [q_value]; decide)
  apply int4096_laws.honest_column keys.member members
    (fun i hi => Nat.lt_of_le_of_lt (indices i hi).2 countBound) distinct (by omega) size _ hm hn equation
  intro pair hp
  obtain ⟨registered, found, honest⟩ := shares pair hp
  have idx := indices pair.1 (List.of_mem_zip hp).1
  rw [registeredAt pair.1 idx.1 idx.2] at found
  rw [← Option.some.inj found] at honest
  exact honest

/-- The opened rows are a permutation of the counted rows, with every column
    in its original position inside its row. The ceremony supplies share keys.
    Reencryption witnesses and truthful guardian factors are hypotheses. -/
theorem opened_rows_perm {keys : ElectionContext.Keys} {threshold : Nat}
    {counted last : Rows} {stages : List Rows} {countedPlain openedPlain : List (List Nat)}
    (certified : CeremonyKeys.ShareKeys keys threshold)
    (initial : EncryptedRows keys.joint counted countedPlain)
    (shuffled : Stages keys.joint counted stages last)
    (opened : Aligned (Aligned (Opens keys threshold)) last openedPlain) :
    openedPlain.Perm countedPlain := by
  obtain ⟨finalPlain, perm, encrypted⟩ := stages_preserve keys.member shuffled initial
  have cellUnique (a : Cell) (b c : Nat) (h : Encrypts keys.joint a b)
      (hs : Opens keys threshold a c) := opening_recovers certified h hs
  have rowUnique (a : List Cell) (b c : List Nat)
      (h : Aligned (Encrypts keys.joint) a b) (hs : Aligned (Opens keys threshold) a c) :=
    unique cellUnique h hs
  have recovered := unique rowUnique encrypted opened
  exact recovered ▸ perm.symm

end SafeVote.Format2.ShuffleOpening
