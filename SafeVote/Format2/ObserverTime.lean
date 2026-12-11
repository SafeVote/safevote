/-! # UTC collection times in observer attestations -/

namespace SafeVote.Format2.ObserverTime

/-- Complete Gregorian years since the start of year one, in days. -/
private def daysBeforeYear (year : Nat) : Nat :=
  let y := year - 1
  365 * y + y / 4 - y / 100 + y / 400

/-- Parse exactly YYYY-MM-DDTHH:MM:SSZ, years 0001 through 9999.
    Unix seconds are signed so valid pre-epoch dates stay distinct. -/
def unixSeconds (s : String) : Option Int := do
  guard (s.utf8ByteSize == 20 && s.endsWith "Z")
  let [date, time] := (s.dropEnd 1).toString.splitOn "T" | none
  let [y, m, d] := date.splitOn "-" | none
  let [hh, mm, ss] := time.splitOn ":" | none
  guard (y.length == 4 && [m, d, hh, mm, ss].all (·.length == 2))
  let year ← y.toNat?
  let month ← m.toNat?
  let day ← d.toNat?
  let hour ← hh.toNat?
  let minute ← mm.toNat?
  let second ← ss.toNat?
  guard (year > 0 && month > 0 && hour < 24 && minute < 60 && second < 60)
  let leap := year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)
  let lengths := [31, if leap then 29 else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  let last ← lengths[month - 1]?
  guard (day > 0 && day ≤ last)
  let days := daysBeforeYear year + (lengths.take (month - 1)).sum + (day - 1)
  let sinceEpoch := Int.ofNat days - Int.ofNat (daysBeforeYear 1970)
  return sinceEpoch * 86400 + Int.ofNat (hour * 3600 + minute * 60 + second)

end SafeVote.Format2.ObserverTime
