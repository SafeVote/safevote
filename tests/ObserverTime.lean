import SafeVote.Format2.ObserverTime

open SafeVote.Format2.ObserverTime

-- Independently calculated with Python datetime relative to 1970-01-01 UTC.
private def valid : List (String × Int) := [
  ("0001-01-01T00:00:00Z", -62135596800),
  ("0004-02-29T00:00:00Z", -62035891200),
  ("0100-03-01T00:00:00Z", -59006361600),
  ("0400-02-29T00:00:00Z", -49539340800),
  ("1582-10-10T00:00:00Z", -12219724800),
  ("1600-02-29T00:00:00Z", -11670998400),
  ("1900-02-28T23:59:59Z", -2203891201),
  ("1900-03-01T00:00:00Z", -2203891200),
  ("1969-12-31T23:59:59Z", -1),
  ("1970-01-01T00:00:00Z", 0),
  ("1970-01-01T00:00:01Z", 1),
  ("1970-12-01T00:00:00Z", 28857600),
  ("2000-02-29T12:34:56Z", 951827696),
  ("2000-03-01T00:00:00Z", 951868800),
  ("2024-02-29T00:00:00Z", 1709164800),
  ("2038-01-19T03:14:08Z", 2147483648),
  ("2100-03-01T00:00:00Z", 4107542400),
  ("2400-02-29T00:00:00Z", 13574563200),
  ("9999-12-31T23:59:59Z", 253402300799)]

private def invalid : List String := [
  "0000-01-01T00:00:00Z", "10000-01-01T00:00:00Z",
  "0100-02-29T00:00:00Z", "1900-02-29T00:00:00Z", "2100-02-29T00:00:00Z",
  "2000-02-30T00:00:00Z", "2025-02-29T00:00:00Z",
  "2024-00-01T00:00:00Z", "2024-13-01T00:00:00Z", "2024-01-00T00:00:00Z",
  "2024-01-32T00:00:00Z", "2024-04-31T00:00:00Z", "2024-06-31T00:00:00Z",
  "2024-09-31T00:00:00Z", "2024-11-31T00:00:00Z",
  "2024-01-01T24:00:00Z", "2024-01-01T00:60:00Z", "2016-12-31T23:59:60Z",
  "2024-1-001T00:00:00Z", "2024-01-01T0:000:00Z", "2024-01-01T00:00:+1Z",
  "2024-01-01 00:00:00Z", "2024-01-01t00:00:00z", "2024-01-01T00:00:00",
  "2024-01-01T00:00:00+00:00", "2024-01-01T00:00:00.0Z", "2024-01-01T00:00:00Z\n"]

def main : IO Unit := do
  for (stamp, seconds) in valid do
    unless unixSeconds stamp == some seconds do
      throw (IO.userError s!"Unexpected Unix time for {stamp}")
  for stamp in invalid do
    unless (unixSeconds stamp).isNone do
      throw (IO.userError s!"Accepted invalid observer time {stamp}")
  IO.println s!"Checked {valid.length} observer times and rejected {invalid.length} invalid times."
