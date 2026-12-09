-- Private administration storage. Keep it off the intake and publication hosts.
CREATE TABLE elections (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  spec TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  frozen_roll TEXT,
  digest TEXT,
  CHECK ((frozen_roll IS NULL) = (digest IS NULL))
) STRICT;
CREATE INDEX by_owner ON elections(owner);

CREATE TABLE seats (
  id TEXT PRIMARY KEY,
  election TEXT NOT NULL REFERENCES elections(id),
  label TEXT NOT NULL,
  label_key TEXT NOT NULL,
  recipient TEXT,
  status TEXT NOT NULL CHECK (status IN ('invited','enrolled','withdrawn')),
  token_hash TEXT UNIQUE,
  expires INTEGER,
  nonce TEXT,
  proof_deadline INTEGER,
  voter TEXT UNIQUE,
  CHECK ((status = 'invited') = (token_hash IS NOT NULL)),
  CHECK ((status = 'invited') = (expires IS NOT NULL)),
  CHECK ((nonce IS NULL) = (proof_deadline IS NULL)),
  CHECK (nonce IS NULL OR status = 'invited'),
  CHECK (voter IS NULL OR status = 'enrolled')
) STRICT;
CREATE INDEX by_election ON seats(election);
CREATE UNIQUE INDEX active_label ON seats(election, label_key) WHERE status <> 'withdrawn';
CREATE UNIQUE INDEX active_recipient ON seats(election, recipient) WHERE status <> 'withdrawn';

-- A used key cannot be enrolled again, including after withdrawal. No seat,
-- owner, time or election identifier is stored alongside the fingerprint.
CREATE TABLE used_keys (fingerprint TEXT PRIMARY KEY) STRICT, WITHOUT ROWID;

CREATE TABLE history (
  election TEXT NOT NULL REFERENCES elections(id),
  revision INTEGER NOT NULL,
  at INTEGER NOT NULL,
  action TEXT NOT NULL,
  seat_id TEXT,
  commitment TEXT,
  previous TEXT NOT NULL,
  digest TEXT NOT NULL,
  PRIMARY KEY(election, revision)
) STRICT;

CREATE TRIGGER fixed_election BEFORE UPDATE ON elections
WHEN OLD.digest IS NOT NULL OR OLD.owner <> NEW.owner OR OLD.id <> NEW.id OR OLD.spec <> NEW.spec
BEGIN SELECT RAISE(ABORT,'immutable-election'); END;
CREATE TRIGGER retain_election BEFORE DELETE ON elections
BEGIN SELECT RAISE(ABORT,'immutable-election'); END;
CREATE TRIGGER fixed_seat BEFORE UPDATE ON seats
WHEN OLD.election <> NEW.election OR OLD.id <> NEW.id OR OLD.label <> NEW.label
  OR OLD.label_key <> NEW.label_key
  OR (OLD.status='withdrawn' AND NEW.status<>'withdrawn')
  OR (OLD.status='enrolled' AND NEW.status='invited')
  OR (OLD.voter IS NOT NULL AND NEW.voter IS NOT NULL AND OLD.voter<>NEW.voter)
  OR (NEW.recipient IS NOT NULL AND NEW.recipient IS NOT OLD.recipient)
  OR (SELECT digest FROM elections WHERE id = OLD.election) IS NOT NULL
BEGIN SELECT RAISE(ABORT,'immutable-seat'); END;
CREATE TRIGGER fixed_roll BEFORE INSERT ON seats
WHEN (SELECT digest FROM elections WHERE id = NEW.election) IS NOT NULL
BEGIN SELECT RAISE(ABORT,'immutable-seat'); END;
CREATE TRIGGER retain_seat BEFORE DELETE ON seats
BEGIN SELECT RAISE(ABORT,'immutable-seat'); END;
CREATE TRIGGER retain_history BEFORE DELETE ON history
BEGIN SELECT RAISE(ABORT,'immutable-history'); END;
CREATE TRIGGER fixed_history BEFORE UPDATE ON history
BEGIN SELECT RAISE(ABORT,'immutable-history'); END;
CREATE TRIGGER history_order BEFORE INSERT ON history
WHEN NEW.revision <> 1 + (SELECT revision FROM elections WHERE id = NEW.election)
  OR (SELECT digest FROM elections WHERE id = NEW.election) IS NOT NULL
BEGIN SELECT RAISE(ABORT,'invalid-history'); END;
CREATE TRIGGER fixed_key BEFORE UPDATE ON used_keys
BEGIN SELECT RAISE(ABORT,'immutable-key'); END;
CREATE TRIGGER retain_key BEFORE DELETE ON used_keys
BEGIN SELECT RAISE(ABORT,'immutable-key'); END;
