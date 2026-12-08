import SafeVote.Wire

open SafeVote.Wire

/-- Read through EOF, or stop as soon as the request exceeds the byte budget. -/
private def readRequest (s : IO.FS.Stream) : IO ByteArray := do
  let mut bytes := ByteArray.empty
  repeat
    let chunk ← s.read (min 65536 (maxBytes + 1 - bytes.size)).toUSize
    bytes := bytes ++ chunk
    if chunk.isEmpty || bytes.size > maxBytes then return bytes
  return bytes

def main : IO UInt32 := do
  let result := evaluate (← readRequest (← IO.getStdin))
  (← IO.getStdout).putStrLn (render result)
  return if result.isOk then 0 else 1
