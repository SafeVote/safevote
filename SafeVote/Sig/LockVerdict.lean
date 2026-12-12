import SafeVote.Sig.Representative
import SafeVote.Sig.MlDispatch
import SafeVote.Sig.NamedEcdsa
import SafeVote.Sig.SlhDispatch

namespace SafeVote.Sig.Representative

/-- The three components bind one representative to three different checks.
    The fixed lengths also determine the split of the untagged wire bytes. -/
def LockConditions (key repr sig : Bytes) : Prop :=
  ∃ mk ek sk ms es ss : Bytes,
    key = mk ++ (ek ++ sk) ∧ sig = ms ++ (es ++ ss) ∧
    (mk.size = 1952 ∧ ms.size = 3309 ∧
      MlDispatch.Conditions MlDsa.mlDsa65 mk repr ms "COMPSIG-MLDSA65-ECDSA-P384-SHA512".toUTF8) ∧
    (ek.size = 97 ∧ es.size = 96 ∧
      Ecdsa.Named.Accepts .fixed Ecdsa.P384 48 48 (Sha512.sha384 repr) ek es .empty) ∧
    (sk.size = 48 ∧ ss.size = 16224 ∧
      SlhDsa.Accepted .s192 sk repr ss "mldsa65-p384-slh192s".toUTF8)

private theorem lock_ml (k m s ctx : Bytes) :
    MlDsa.Verify MlDsa.mlDsa65 k m s ctx = true ↔
      MlDispatch.Conditions MlDsa.mlDsa65 k m s ctx :=
  MlDispatch.verify_iff .m65 k m s ctx

private theorem lock_ec (k m s : Bytes) :
    Ecdsa.verifyBytes Ecdsa.P384_SHA384.curve Ecdsa.P384_SHA384.Hash
      Ecdsa.P384_SHA384.curve.decodeFixed k m s = true ↔
    Ecdsa.Named.Accepts .fixed Ecdsa.P384 48 48 (Sha512.sha384 m) k s .empty :=
  (Ecdsa.Named.p384_sha384 .fixed k m s .empty).1

private theorem lock_slh (k m s ctx : Bytes) :
    SlhDsa.slh_verify SlhDsa.sha2_192s m s ctx k = true ↔ SlhDsa.Accepted .s192 k m s ctx :=
  SlhDsa.dispatch_iff .s192 k m s ctx

def LockAccepted (key m sig : Bytes) : Prop :=
  ∃ repr, checked .m65p384 m "sv2/mldsa65-p384-slh192s/lock".toUTF8 = some repr ∧
    LockConditions key repr sig

theorem lock_accepts_iff (key m sig : Bytes) :
    Format2.ElectionLock.signatureOK key m sig = true ↔ LockAccepted key m sig := by
  rw [election_lock_iff]
  simp only [LockAccepted, LockParts, LockConditions, lock_ml, lock_ec, lock_slh]

theorem lock_refuses_iff (key m sig : Bytes) :
    Format2.ElectionLock.signatureOK key m sig = false ↔ ¬ LockAccepted key m sig := by
  rw [← lock_accepts_iff]
  simp

end SafeVote.Sig.Representative
