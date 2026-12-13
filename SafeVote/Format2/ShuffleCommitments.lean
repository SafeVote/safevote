import SafeVote.Format2.ShuffleProof
import SafeVote.Format2.ShuffleMultiExp
import SafeVote.Profile.PublicProof

/-! Verifier commitment reconstruction for the integer Terelius–Wikström
    argument. All exponents are public. The caller checks group membership,
    decodes the proof and derives the generators and batch scalars. -/
namespace SafeVote.Format2.ShuffleCommitments
open Profile Cbor

abbrev Row := List (Bytes × Bytes)

/-- Rectangular shape and canonical point width; membership is checked by
    the statement verifier before the same points enter its transcript. -/
private def rowShape (width : Nat) (row : Row) : Bool :=
  row.length == width && row.all fun (a,b) => a.size == 512 && b.size == 512

def foldProduct (xs : List Nat) := xs.foldl mul 1

/-- Each use follows equality of the two list lengths in reconstruct. -/
def weightedProduct (xs exponents : List Nat) : Nat :=
  (xs.zip exponents).foldl (fun acc (x,e) => mul acc (power x e)) 1

/-- Native public products amortize bucket setup at 32 pairs. This cutoff
    has been measured on the native verifier; Wasm keeps its current path. -/
def selectedWeightedProduct (xs exponents : List Nat) : Nat :=
  if !System.Platform.target.startsWith "wasm" &&
      !(xs.drop 31).isEmpty && !(exponents.drop 31).isEmpty then
    ShuffleMultiExp.product xs exponents
  else weightedProduct xs exponents

@[csimp] theorem weightedProduct_eq_selected : weightedProduct = selectedWeightedProduct := by
  funext xs exponents
  unfold selectedWeightedProduct
  split
  · exact (ShuffleMultiExp.product_eq xs exponents).symm
  · rfl

/-- Advance both coordinate products for one weighted row. -/
def addRow (acc : List (Nat × Nat)) (weighted : Row × Nat) : List (Nat × Nat) :=
  acc.zipWith (fun (left,right) (a,b) =>
    (mul left (power (num a) weighted.2),mul right (power (num b) weighted.2))) weighted.1

/-- Accumulate both ciphertext coordinates across rows for every column.
    Walking rows once avoids repeatedly indexing linked lists by column. -/
def columnProducts (width : Nat) (rows : List Row) (exponents : List Nat) : List (Nat × Nat) :=
  (rows.zip exponents).foldl addRow (List.replicate width (1,1))

private def leftValue (row : Row) : Nat := num (row.headD default).1
private def rightValue (row : Row) : Nat := num (row.headD default).2

/-- On a single-column matrix both coordinates follow precisely their own
    weighted product, from any starting accumulator. -/
private theorem singleColumn_fold (rows : List Row) (es : List Nat) (left right : Nat)
    (shape : ∀ r ∈ rows, r.length = 1) :
    (rows.zip es).foldl addRow [(left,right)] =
      [(((rows.map leftValue).zip es).foldl (fun acc t => mul acc (power t.1 t.2)) left,
        ((rows.map rightValue).zip es).foldl (fun acc t => mul acc (power t.1 t.2)) right)] := by
  induction rows generalizing es left right with
  | nil => simp
  | cons row tail ih =>
    have ⟨cell,eq⟩ := List.length_eq_one_iff.mp (shape row (by simp))
    subst row
    cases es with
    | nil => simp
    | cons exponent es =>
      have step := ih es (mul left (power (num cell.1) exponent))
        (mul right (power (num cell.2) exponent)) (fun r h => shape r (by simp [h]))
      simpa [addRow,leftValue,rightValue] using step

/-- Bucket powers amortize on a full column of public native terms. Keep
    other widths, count mismatches and ragged inputs on the general fold. -/
def selectedColumnProducts (width : Nat) (rows : List Row) (es : List Nat) : List (Nat × Nat) :=
  if !System.Platform.target.startsWith "wasm" && width == 1 && !(rows.drop 31).isEmpty &&
      rows.length == es.length && rows.all (fun row => row.length == 1) then
    [(weightedProduct (rows.map leftValue) es, weightedProduct (rows.map rightValue) es)]
  else columnProducts width rows es

@[csimp] theorem columnProducts_eq_selected : columnProducts = selectedColumnProducts := by
  funext width rows es
  unfold selectedColumnProducts
  split
  · rename_i guard
    simp only [Bool.and_eq_true, beq_iff_eq] at guard
    obtain ⟨⟨⟨⟨_,rfl⟩,_⟩,_⟩,hs⟩ := guard
    have shape (r) (hr : r ∈ rows) : r.length = 1 := by
      simpa using List.all_eq_true.mp hs r hr
    exact singleColumn_fold rows es 1 1 shape
  · rfl

/-- A rectangular matrix with one exponent per row passes every row to the
    accumulation and retains one independent coordinate pair per column. -/
theorem column_coverage {w : Nat} {rows : List Row} {exponents : List Nat}
    (shape : ∀ r ∈ rows, r.length = w) (count : exponents.length = rows.length) :
    (rows.zip exponents).length = rows.length ∧ (columnProducts w rows exponents).length = w := by
  refine ⟨by simp [List.length_zip, count], ?_⟩
  have width (pairs : List (Row × Nat)) (acc : List (Nat × Nat)) (initial : acc.length = w)
      (complete : ∀ p ∈ pairs, p.1.length = w) : (pairs.foldl addRow acc).length = w := by
    induction pairs generalizing acc with
    | nil => exact initial
    | cons p tail ih =>
      apply ih
      · simp [addRow, List.length_zipWith, initial, complete p (by simp)]
      · intro v hv; exact complete v (List.mem_cons_of_mem _ hv)
  apply width <;> try simp
  exact fun r e h => shape r (List.of_mem_zip h).1

private def twoPowers (a x b y : Nat) := PublicProof.product a b {v := x, c := y}

private def element (x : Nat) : Value := .bytes (point x)

/-- One encoded coordinate in the verifier's t4 pair. -/
def columnElement (input challenge base response shuffled : Nat) : Value :=
  element (mul (twoPowers input challenge base response) shuffled)

/-- The public group statements in the t1 and t2 equations. -/
def sumStatement (commitments generators : List Nat) : Nat :=
  mul (foldProduct commitments) (power (foldProduct generators) (q - 1))

def endStatement (last initial total : Nat) : Nat :=
  mul last (power initial ((q - total) % q))

/-- t1 and t2 each have one blinding response on the generator. -/
def blindingElement (statement challenge response : Nat) : Value :=
  element (twoPowers statement challenge g response)

/-- t3 uses the same permuted responses as the output columns and the links. -/
def weightedElement (commitments batch generators permuted : List Nat)
    (challenge response : Nat) : Value :=
  columnElement (weightedProduct commitments batch) challenge g response
    (weightedProduct generators permuted)

/-- One tLink with its predecessor and both row responses. -/
def linkElement (here previous challenge permuted link : Nat) : Value :=
  columnElement here challenge previous permuted (power g link)

/-- Reconstruct ordered chain commitments and retain the last public chain element.
    The verifier checks equal list lengths before this traversal. -/
def chainElements (previous challenge : Nat) (chain : List Bytes) (permuted : List Nat)
    (links : List Bytes) (acc : Array Value) : Nat × Array Value :=
  match chain, permuted, links with
  | d :: ds, s :: ss, r :: rs =>
    let here := num d
    chainElements here challenge ds ss rs
      (acc.push (linkElement here previous challenge s (num r)))
  | _, _, _ => (previous, acc)

private def columnValues (ciphertexts shuffled : List (Nat × Nat)) (e k : Nat)
    (columns : List Bytes) : List Value := Id.run do
  let mut t4 := #[]
  for (a,b) in ciphertexts, (x,y) in shuffled, response in columns do
    let r := num response
    t4 := t4.push (.array [columnElement a e g r x, columnElement b e k r y])
  return t4.toList

/-- Public fields hashed by the final Fiat–Shamir challenge. -/
structure Fields where
  t1 : Value
  t2 : Value
  t3 : Value
  columns : List Value
  links : List Value

def Fields.value (f : Fields) : Value :=
  .array [f.t1,f.t2,f.t3,.array f.columns,.array f.links]

/-- The five public commitment fields after validation, in transcript order. -/
def commitmentFields (input output : List Row) (w : Nat) (key h0 : Bytes)
    (rest : List Bytes) (proof : ShuffleProof.Body) (batch : List Nat) : Fields :=
  let e := num proof.challenge
  let hs := rest.map num
  let cs := proof.permutation.map num
  let permuted := proof.permuted.map num
  let initial := num h0
  let total := batch.foldl (fun acc u => (acc * u) % q) 1
  let (last,links) := chainElements initial e proof.chain permuted proof.links #[]
  let t1 := blindingElement (sumStatement cs hs) e (num proof.sum)
  let t2 := blindingElement (endStatement last initial total) e (num proof.product)
  let t3 := weightedElement cs batch hs permuted e (num proof.weighted)
  let columns := columnValues (columnProducts w input batch) (columnProducts w output permuted)
    e (num key) proof.columns
  ⟨t1,t2,t3,columns,links.toList⟩

/-- Output order is t1, t2, t3, the ordered pairs t4, and the chain links.
    Responses use mask minus challenge times witness; their factors multiply
    the public challenge powers directly. The only inverse exponents occur in
    the aggregate permutation and chain-end statements. -/
def reconstruct (input output : List Row) (key : Bytes) (generators : List Bytes)
    (proof : ShuffleProof.Body) (batch : List Nat) : Check Value := do
  let row :: _ := input | throw "proof.shuffle"
  let h0 :: rest := generators | throw "proof.shuffle"
  let n := input.length
  let w := row.length
  require (w > 0 && output.length == n && rest.length == n && batch.length == n &&
    proof.permutation.length == n && proof.chain.length == n && proof.permuted.length == n &&
    proof.links.length == n && proof.columns.length == w &&
    input.all (rowShape w) && output.all (rowShape w)) "proof.shuffle"
  require (key.size == 512 && generators.all (·.size == 512) &&
    proof.permutation.all (·.size == 512) && proof.chain.all (·.size == 512) &&
    [proof.challenge,proof.sum,proof.product,proof.weighted].all (·.size == 32) &&
    proof.columns.all (·.size == 32) && proof.permuted.all (·.size == 32) &&
    proof.links.all (·.size == 32) && batch.all (· < q)) "proof.shuffle"
  return (commitmentFields input output w key h0 rest proof batch).value

end SafeVote.Format2.ShuffleCommitments
