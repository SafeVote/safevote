import SafeVote.Reconcile.Codec

/-- Private stdin only. Avoid command-line arguments containing an identity list. -/
def main (args : List String) : IO UInt32 := do
  let input ← IO.getStdin
  let mut bytes := ByteArray.empty
  repeat
    let next ← input.read (min 65536 (SafeVote.Reconcile.Codec.maxBytes + 1 - bytes.size)).toUSize
    bytes := bytes ++ next
    if next.isEmpty || bytes.size > SafeVote.Reconcile.Codec.maxBytes then break
  let result := SafeVote.Reconcile.Codec.evaluate args bytes
  (← IO.getStdout).putStrLn (SafeVote.Reconcile.Codec.render result)
  return if result.isOk then 0 else 1
