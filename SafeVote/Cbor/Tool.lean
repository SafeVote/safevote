import SafeVote.Cbor.Examples
import SafeVote.Format2.LogEntry

/-! # The encoding at the command line

`safevote cbor` answers for the decoder so that another implementation can be
held against it. It prints one line for each input:

    accept <bytes read> <the value>
    refuse <code>

The value is in the diagnostic notation of RFC 8949 section 8, in one spelling:
decimal integers, `h'..'` in lowercase hexadecimal, `[a, b]`, and text between
double quotes in printable ASCII, with `\"`, `\\` and `\uXXXX` for each UTF-16
unit of every other character.

    safevote cbor <entry> <depth> <size>   standard input as one input
    safevote cbor lines                    a line `<entry> <depth> <size> <hex>` at a time,
                                           the hexadecimal in lowercase
    safevote cbor speed <depth> <size> <entry> <runs>
                                           standard input as rows one after another:
                                           the time to read them and to write them again

The entries are `item`, the whole input as one item; `prefix`, one item from
the front of the input; `token` and `text`, the whole input as a token or as
text with no control character; and `row`, the whole input as a row of
`Example.Row`. For `log-entry`, an entry of the format 2 log, the lowercase hex
leaf hash precedes the diagnostic value, separated by one space.

Nothing here is part of what the theorems are about except the functions it calls. -/

namespace SafeVote.Cbor

/-- A lowercase hexadecimal digit. -/
def hexDigit (n : Nat) : Char :=
  if n < 10 then Char.ofNat (48 + n) else Char.ofNat (87 + n)

def pushHex (acc : String) (b : UInt8) : String :=
  (acc.push (hexDigit (b.toNat / 16))).push (hexDigit (b.toNat % 16))

/-- One UTF-16 unit as `\uXXXX`. -/
def pushUnit (acc : String) (unit : Nat) : String :=
  ((((acc ++ "\\u").push (hexDigit (unit / 4096 % 16))).push (hexDigit (unit / 256 % 16))).push
    (hexDigit (unit / 16 % 16))).push (hexDigit (unit % 16))

def pushChar (acc : String) (c : Char) : String :=
  let n := c.toNat
  if n = 34 then acc ++ "\\\""
  else if n = 92 then acc ++ "\\\\"
  else if 32 ≤ n ∧ n < 127 then acc.push c
  else if n < 65536 then pushUnit acc n
  else pushUnit (pushUnit acc (55296 + (n - 65536) / 1024)) (56320 + (n - 65536) % 1024)

mutual
/-- Appends a value in diagnostic notation. -/
def Value.render (acc : String) : Value → String
  | .uint n => acc ++ toString n.toNat
  | .bytes b => (b.foldl pushHex (acc ++ "h'")).push '\''
  | .text s => (s.foldl pushChar (acc.push '"')).push '"'
  | .array [] => acc ++ "[]"
  | .array (item :: rest) => (renderRest (item.render (acc.push '[')) rest).push ']'
def renderRest (acc : String) : List Value → String
  | [] => acc
  | item :: rest => renderRest (item.render (acc ++ ", ")) rest
end

def nibble (b : UInt8) : Option Nat :=
  if 48 ≤ b.toNat ∧ b.toNat ≤ 57 then some (b.toNat - 48)
  else if 97 ≤ b.toNat ∧ b.toNat ≤ 102 then some (b.toNat - 87)
  else none

def unhexFrom (raw : ByteArray) : (count pos : Nat) → ByteArray → Option ByteArray
  | 0, _, acc => some acc
  | count + 1, pos, acc =>
    match nibble (byte raw pos), nibble (byte raw (pos + 1)) with
    | some high, some low =>
      unhexFrom raw count (pos + 2) (acc.push (UInt8.ofNat (high * 16 + low)))
    | _, _ => none

/-- The bytes that lowercase hexadecimal stands for. -/
def unhex (s : String) : Option ByteArray :=
  let raw := s.toUTF8
  if raw.size % 2 = 1 then none else unhexFrom raw (raw.size / 2) 0 .empty

/-- The answer of a codec for one input: what it read, written as data again. -/
def typed {α : Type} (c : Codec α) (limits : Limits) (bs : ByteArray) : Except Refusal String :=
  match c.decode limits bs with
  | .error e => .error e
  | .ok a => .ok ((c.enc a).render s!"accept {bs.size} ")

/-- The answer for one input. -/
def answer (entry : String) (limits : Limits) (bs : ByteArray) : Except Refusal String :=
  match entry with
  | "item" =>
    match decode limits bs with
    | .error e => .error e
    | .ok v => .ok (v.render s!"accept {bs.size} ")
  | "prefix" =>
    match decodePrefix limits bs with
    | .error e => .error e
    | .ok (v, rest) => .ok (v.render s!"accept {bs.size - rest.size} ")
  | "token" => typed Codec.token limits bs
  | "text" => typed (Codec.text limits.size) limits bs
  | "row" => typed Example.Row.codec limits bs
  | _ => .ok "fault unknown-entry"

def reply (entry : String) (limits : Limits) (bs : ByteArray) : String :=
  if entry == "log-entry" then
    match Format2.LogEntry.decode limits bs with
    | .error code => "refuse " ++ code
    | .ok value =>
      let hash := (Log.leafHash bs).foldl pushHex ""
      (Format2.LogEntry.codec.enc value).render s!"accept {bs.size} {hash} "
  else
    match answer entry limits bs with
    | .error e => "refuse " ++ e.code
    | .ok line => line

/-- The answer for one line of `safevote cbor lines`, with or without its
    newline. A line that ends after the size stands for the empty input. -/
def replyLine (line : String) : String :=
  let ask (entry depth size hex : String) : String :=
    match depth.toNat?, size.toNat?, unhex hex with
    | some depth, some size, some bs => reply entry ⟨depth, size⟩ bs
    | _, _, _ => "fault invalid-line"
  match (line.splitOn "\n").headD "" |>.splitOn " " with
  | [entry, depth, size, hex] => ask entry depth size hex
  | [entry, depth, size] => ask entry depth size ""
  | _ => "fault invalid-line"

/-- Reads rows one after another until the input ends. -/
def readRows (limits : Limits) (bs : ByteArray) :
    (fuel pos : Nat) → Array Value → Except Refusal (Array Value)
  | 0, _, acc => .ok acc
  | fuel + 1, pos, acc =>
    if bs.size ≤ pos then .ok acc
    else
      match decodeFrom limits bs pos with
      | .error e => .error e
      | .ok (v, next) => readRows limits bs fuel next (acc.push v)

/-- Standard input through its end, or its start once more than `limit` bytes have come. -/
def readUpTo (input : IO.FS.Stream) (limit : Nat) : IO ByteArray := do
  let mut bytes := ByteArray.empty
  repeat
    let chunk ← input.read (min 65536 (limit + 1 - bytes.size)).toUSize
    bytes := bytes ++ chunk
    if chunk.isEmpty || bytes.size > limit then return bytes
  return bytes

/-- One timed run: read every row, then write every row, and say whether the
    bytes written are the bytes read. -/
def speedRun (limits : Limits) (asRows : Bool) (bs : ByteArray) : IO String := do
  let start ← IO.monoNanosNow
  let read ← IO.lazyPure fun _ => readRows limits bs bs.size 0 #[]
  match read with
  | .error e => return "refuse " ++ e.code
  | .ok values =>
    if asRows then
      let rows ← IO.lazyPure fun _ => values.mapM Example.Row.codec.dec
      match rows with
      | .error e => return "refuse " ++ e.code
      | .ok rows =>
        let middle ← IO.monoNanosNow
        let written ← IO.lazyPure fun _ =>
          rows.foldl (fun acc row => (Example.Row.codec.enc row).write acc) .empty
        let stop ← IO.monoNanosNow
        return s!"rows {rows.size} bytes {bs.size} read-ns {middle - start} " ++
          s!"write-ns {stop - middle} same {written == bs}"
    else
      let middle ← IO.monoNanosNow
      let written ← IO.lazyPure fun _ => values.foldl (fun acc v => v.write acc) .empty
      let stop ← IO.monoNanosNow
      return s!"rows {values.size} bytes {bs.size} read-ns {middle - start} " ++
        s!"write-ns {stop - middle} same {written == bs}"

/-- `safevote cbor …`. Returns the exit status: 0 for an accepted input or a
    finished batch, 1 for a refusal or a request that makes no sense. -/
def command (input : IO.FS.Stream) (args : List String) : IO UInt32 := do
  let output ← IO.getStdout
  match args with
  | ["lines"] =>
    repeat
      let line ← input.getLine
      if line.isEmpty then break
      output.putStrLn (replyLine line)
    return 0
  | ["speed", depth, size, entry, runs] =>
    match depth.toNat?, size.toNat?, runs.toNat? with
    | some depth, some size, some runs =>
      let bs ← readUpTo input (256 * 1024 * 1024)
      for _ in [0:runs] do
        output.putStrLn (← speedRun ⟨depth, size⟩ (entry == "row") bs)
      return 0
    | _, _, _ =>
      output.putStrLn "fault invalid-arguments"
      return 1
  | [entry, depth, size] =>
    match depth.toNat?, size.toNat? with
    | some depth, some size =>
      let cap := if entry == "log-entry" then Log.maxEntryBytes else size
      let line := reply entry ⟨depth, size⟩ (← readUpTo input cap)
      output.putStrLn line
      return if line.startsWith "accept " then 0 else 1
    | _, _ =>
      output.putStrLn "fault invalid-arguments"
      return 1
  | _ =>
    output.putStrLn "fault invalid-arguments"
    return 1

end SafeVote.Cbor
