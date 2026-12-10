namespace SafeVote

/-- Read through EOF, or stop as soon as the request exceeds the byte budget. -/
def readRequest (s : IO.FS.Stream) (limit : Nat) : IO ByteArray := do
  let mut bytes := ByteArray.empty
  repeat
    let chunk ← s.read (min 65536 (limit + 1 - bytes.size)).toUSize
    bytes := bytes ++ chunk
    if chunk.isEmpty || bytes.size > limit then return bytes
  return bytes

end SafeVote
