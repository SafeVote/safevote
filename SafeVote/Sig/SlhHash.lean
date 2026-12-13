import SafeVote.Sig.SlhAddress
import SafeVote.Sig.SlhBytes
import SafeVote.Sig.Sha256Spec
import SafeVote.Sig.Sha512Spec

/-! FIPS 205 §§11.2.1–11.2.2, the SHA-2 hash instantiations for SLH-DSA. -/
namespace SafeVote.Sig.SlhSpec
open SlhDsa (Bytes Params)

/-- The layer byte, eight tree bytes, and the type byte followed by all
three 32-bit words in Figure 18. -/
def addressBytes (a : Bytes) : Bytes :=
  a.extract 3 4 ++ a.extract 8 16 ++ a.extract 19 32

theorem addressBytes_eq (a : Bytes) : SlhDsa.compressed a = addressBytes a := by
  unfold SlhDsa.compressed addressBytes
  rw [ByteArray.append_assoc, ByteArray.extract_append_extract]
  rfl

private def hashInput (width n : Nat) (seed address message : Bytes) : Bytes :=
  seed ++ ⟨Array.replicate (width - n) 0⟩ ++ addressBytes address ++ message

def leafHash (p : Params) (seed address message : Bytes) : Bytes :=
  (Sha256Spec.digest (hashInput 64 p.n seed address message)).extract 0 p.n

def nodeHash (p : Params) (seed address message : Bytes) : Bytes :=
  if p.n = 16 then leafHash p seed address message
  else (Sha512Spec.digest512 (hashInput 128 p.n seed address message)).extract 0 p.n

/-- T uses the same hash, prefix and truncation as H with the caller's
address and the concatenated roots as its payload. -/
def rootsHash (p : Params) (seed address roots : Bytes) : Bytes :=
  nodeHash p seed address roots

/-- RFC 8017 Appendix B.2.1. Concatenate hashes of the seed with each
four-byte big-endian counter and return the requested prefix. -/
def mask (hash : Bytes → Bytes) (width : Nat) (seed : Bytes) (length : Nat) : Bytes :=
  let blocks := (List.range ((length + width - 1) / width)).map fun i => hash (seed ++ octets i 4)
  (blocks.foldl (· ++ ·) ByteArray.empty).extract 0 length

theorem mgf1_eq (hash : Bytes → Bytes) (width : Nat) (seed : Bytes) (length : Nat) :
    SlhDsa.MGF1 hash width seed length = mask hash width seed length := by
  simp [SlhDsa.MGF1,mask,List.foldl_map,Std.Legacy.Range.forIn_eq_forIn_range',
    Std.Legacy.Range.size,List.range_eq_range',toByte_eq]

def messageHash (p : Params) (R seed root message : Bytes) : Bytes :=
  let input := R ++ seed ++ root ++ message
  if p.n = 16 then mask Sha256Spec.digest 32 (R ++ seed ++ Sha256Spec.digest input) p.m
  else mask Sha512Spec.digest512 64 (R ++ seed ++ Sha512Spec.digest512 input) p.m

private theorem sha256_eq : SlhDsa.SHA_256 = Sha256Spec.digest :=
  funext Sha256Spec.sha256_eq

private theorem sha512_eq : SlhDsa.SHA_512 = Sha512Spec.digest512 :=
  funext Sha512Spec.sha512_eq

theorem f_eq (p : Params) (seed address message : Bytes) :
    SlhDsa.F p seed address message = leafHash p seed address message := by
  simp only [SlhDsa.F,leafHash,hashInput,toByte_eq,octets_zero,addressBytes_eq,sha256_eq]

theorem h_eq (p : Params) (seed address message : Bytes) :
    SlhDsa.H p seed address message = nodeHash p seed address message := by
  simp only [SlhDsa.H,nodeHash,leafHash,hashInput,toByte_eq,octets_zero,addressBytes_eq,
    sha256_eq,sha512_eq,beq_iff_eq]

theorem t_eq (p : Params) (seed address message : Bytes) :
    SlhDsa.T p seed address message = rootsHash p seed address message :=
  h_eq p seed address message

theorem h_msg_eq (p : Params) (R seed root message : Bytes) :
    SlhDsa.H_msg p R seed root message = messageHash p R seed root message := by
  simp only [SlhDsa.H_msg,messageHash,beq_iff_eq,mgf1_eq,sha256_eq,sha512_eq]

end SafeVote.Sig.SlhSpec
