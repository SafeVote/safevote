import SafeVote.Format2.ElectionContext
import SafeVote.Profile.P384
import SafeVote.Profile.Checked

/-! Post-lock P-384 election code from §3.2. The caller authenticates the pin,
roll head, ceremony digest and guardian ordering. -/
namespace SafeVote.Format2.CurveContext
open Cbor Profile
open Sig.Ecdsa (Point)

def rollContext (pin rollHead : Digest) : Digest :=
  ElectionContext.roll (ElectionContext.definitionFor SuiteSpec.p384 pin) rollHead

def keysFields (hr ceremony : Digest) (joint : Bytes) (shares : List Bytes) : Value :=
  .array [.bytes hr.val, .bytes ceremony.val, .bytes joint, .array (shares.map Value.bytes)]

def keysInput (hr ceremony : Digest) (joint : Bytes) (shares : List Bytes) : Bytes :=
  "sv2/keys".toUTF8.push 0 ++ encode (keysFields hr ceremony joint shares)

/-- Both registered suites use the same §3.2 keys transcript framing. -/
theorem keysInput_wire (hr ceremony : Digest) (k : ElectionContext.Keys) :
    keysInput hr ceremony k.jointBytes k.shareBytes = ElectionContext.keysInput hr ceremony k := rfl

/-- The signed definition supplies the guardian count. §9.2 permits an identity
share while requiring a nonidentity joint key. Every decoded point is canonical. -/
def checkKeys (count : Nat) (joint : Bytes) (shares : List Bytes) : Check Unit := do
  require (2 ≤ count) "definition.invalid"
  require (shares.length == count) "ceremony.incomplete"
  let some key := P384.decode joint | throw "suite.element"
  require (key != P384.suite.one) "ceremony.incomplete"
  require (shares.all fun raw => (P384.decode raw).isSome) "suite.element"

def election (pin rollHead ceremony : Digest) (count : Nat) (joint : Bytes)
    (shares : List Bytes) : Check Digest := do
  checkKeys count joint shares
  let input := keysInput (rollContext pin rollHead) ceremony joint shares
  return ⟨sha input, Log.sha_size _⟩

attribute [local irreducible] sha rollContext

/-- The code uses the exact ordered, canonical key bytes checked in this call. -/
theorem election_ok {pin rollHead ceremony count joint shares code}
    (ok : election pin rollHead ceremony count joint shares = .ok code) :
    2 ≤ count ∧ shares.length = count ∧
    (∃ key : Point, P384.decode joint = some key ∧ P384.suite.encode key = joint ∧
      P384.suite.member key = true ∧ key ≠ P384.suite.one) ∧
    (∀ raw ∈ shares, ∃ p : Point, P384.decode raw = some p ∧ P384.suite.encode p = raw ∧
      P384.suite.member p = true) ∧
    code.val = sha (keysInput (rollContext pin rollHead) ceremony joint shares) := by
  unfold election at ok
  obtain ⟨_,ok,result⟩ := Checked.bind_ok.mp ok
  unfold checkKeys at ok
  obtain ⟨_,enough,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_,length,ok⟩ := Checked.bind_ok.mp ok
  cases decoded : P384.decode joint with
  | none =>
    simp only [decoded] at ok
    exact False.elim (Checked.throw_ne_ok ok)
  | some key =>
    simp only [decoded] at ok
    obtain ⟨_,nonzero,ok⟩ := Checked.bind_ok.mp ok
    have all := ok
    have h := P384.decode_ok decoded
    refine ⟨of_decide_eq_true (Checked.require_ok.mp enough),
      eq_of_beq (Checked.require_ok.mp length), ⟨key,rfl,h.1,h.2,?_⟩,?_,?_⟩
    · intro same
      subst key
      exact Bool.noConfusion (Checked.require_ok.mp nonzero)
    · intro raw mem
      have yes := List.all_eq_true.mp (Checked.require_ok.mp all) raw mem
      cases read : P384.decode raw with
      | none => simp [read] at yes
      | some p => exact ⟨p,rfl,P384.decode_ok read⟩
    · exact (congrArg (fun (d : Digest) => d.val) (Except.ok.inj result)).symm

/-- At the CBOR wire bound, preserving the code while changing a key or the
guardian count exhibits a SHA-256 collision on these concrete inputs. -/
theorem election_fixes_keys {pin roll ceremony count joint shares code}
    {pin' roll' ceremony' count' joint' shares'}
    (first : election pin roll ceremony count joint shares = .ok code)
    (second : election pin' roll' ceremony' count' joint' shares' = .ok code)
    (bound : (encode (keysFields (rollContext pin roll) ceremony joint shares)).size < 2^64) :
    (joint = joint' ∧ shares = shares' ∧ count = count') ∨
    Log.Collide (keysInput (rollContext pin roll) ceremony joint shares)
      (keysInput (rollContext pin' roll') ceremony' joint' shares') := by
  obtain ⟨_,hl,_,_,hc⟩ := election_ok first
  obtain ⟨_,hl',_,_,hc'⟩ := election_ok second
  by_cases equal : keysInput (rollContext pin roll) ceremony joint shares =
      keysInput (rollContext pin' roll') ceremony' joint' shares'
  · have values := Cbor.encode_injective bound ((ByteArray.append_right_inj _).mp equal)
    simp only [keysFields, Value.array.injEq, List.cons.injEq, Value.bytes.injEq,
      and_true] at values
    obtain ⟨_,_,key,encoded⟩ := values
    have identical : shares = shares' := (List.map_inj_right (fun _ _ h => Value.bytes.inj h)).mp encoded
    exact .inl ⟨key,identical,hl.symm.trans ((congrArg List.length identical).trans hl')⟩
  · exact .inr ⟨equal,hc.symm.trans hc'⟩

end SafeVote.Format2.CurveContext
