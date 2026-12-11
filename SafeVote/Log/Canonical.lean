import SafeVote.Log.CheckpointCanonical
import SafeVote.Log.Quorum

/-! # Unique bytes for a complete note or checkpoint

The text and ordered signature lines distinguish notes. The origin, size,
root and ordered extensions distinguish checkpoint texts. A verifier may
accept several notes for one checkpoint under its witness policy. -/
namespace SafeVote.Log
open Profile (Bytes)

theorem readNote_canonical {raw : Bytes} {n : Note} (ok : readNote raw = some n) :
    printNote n = some raw := readNote_canonical_of readBase64_canonical ok

theorem readNote_unique {a b : Bytes} {n : Note}
    (ha : readNote a = some n) (hb : readNote b = some n) : a = b :=
  Option.some.inj ((readNote_canonical ha).symm.trans (readNote_canonical hb))

/-- A signed checkpoint fixes both its complete note bytes and the separate
    checkpoint text signed by all of the listed signatures. -/
theorem readSigned_canonical {raw : Bytes} {n : Note} {c : Checkpoint}
    (ok : readSigned raw = some (n,c)) :
    printNote n = some raw ∧ printCheckpoint c = some n.text := by
  obtain ⟨hn,hc⟩ := readSigned_ok ok
  exact ⟨readNote_canonical hn, readCheckpoint_canonical hc⟩

theorem readSigned_unique {a b : Bytes} {n : Note} {c : Checkpoint}
    (ha : readSigned a = some (n,c)) (hb : readSigned b = some (n,c)) : a = b :=
  Option.some.inj ((readSigned_canonical ha).1.symm.trans (readSigned_canonical hb).1)

/-- An accepted quorum has canonical checkpoint text and a complete parsed
    note that prints back to its exact, separately supplied signature bytes. -/
theorem verifyCheckpoint_canonical {p : Policy} {raw : Bytes} {v : Verified}
    (ok : verifyCheckpoint p raw = .ok v) :
    ∃ n, readNote raw = some n ∧ printNote n = some raw ∧
      printCheckpoint v.checkpoint = some n.text := by
  obtain ⟨n, hn, hc, _⟩ := verifyCheckpoint_ok ok
  exact ⟨n, hn, readNote_canonical hn, readCheckpoint_canonical hc⟩

end SafeVote.Log
