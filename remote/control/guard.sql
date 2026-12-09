-- A v2 database cannot be reopened by the practice-only v1 registrar.
CREATE TABLE authority (
  singleton INTEGER PRIMARY KEY CHECK (singleton=1),
  pin TEXT NOT NULL
) STRICT;
CREATE TABLE rosters (
  election TEXT PRIMARY KEY REFERENCES elections(id),
  digest TEXT NOT NULL,
  signed TEXT,
  approval TEXT,
  CHECK ((signed IS NULL) <> (approval IS NULL))
) STRICT;
CREATE TRIGGER fixed_authority BEFORE UPDATE ON authority
BEGIN SELECT RAISE(ABORT,'immutable-policy'); END;
CREATE TRIGGER retain_authority BEFORE DELETE ON authority
BEGIN SELECT RAISE(ABORT,'immutable-policy'); END;
CREATE TRIGGER fixed_roster BEFORE UPDATE ON rosters
WHEN NEW.election <> OLD.election OR NEW.digest <> OLD.digest OR OLD.approval IS NOT NULL
  OR NEW.approval IS NULL OR NEW.signed IS NOT NULL
BEGIN SELECT RAISE(ABORT,'immutable-roster'); END;
CREATE TRIGGER retain_roster BEFORE DELETE ON rosters
BEGIN SELECT RAISE(ABORT,'immutable-roster'); END;
PRAGMA user_version=2;
