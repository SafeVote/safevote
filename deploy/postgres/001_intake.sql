-- Install once as a dedicated migration owner. Application logins must neither own
-- this schema nor inherit that owner's privileges. See docs/hosting.md.
BEGIN;
CREATE SCHEMA sv_box;
REVOKE ALL ON SCHEMA sv_box FROM PUBLIC;
CREATE TABLE sv_box.poll (
  pin text COLLATE "C" PRIMARY KEY CHECK (pin ~ '^[a-f0-9]{64}$'),
  opens bigint NOT NULL CHECK (opens BETWEEN 0 AND 4294967294),
  stops bigint NOT NULL CHECK (stops > opens AND stops <= 4294967295),
  intake_role name NOT NULL,
  archive_role name NOT NULL,
  close_role name NOT NULL,
  slots bigint NOT NULL DEFAULT 0 CHECK (slots BETWEEN 0 AND 4294967295),
  retained bigint NOT NULL DEFAULT 0 CHECK (retained BETWEEN 0 AND slots),
  last_second bigint NOT NULL DEFAULT 0,
  frozen boolean NOT NULL DEFAULT false,
  -- The deadline's latch: this database has read its clock at stops or later.
  ended boolean NOT NULL DEFAULT false,
  writer_hash text COLLATE "C" NOT NULL DEFAULT '' CHECK (writer_hash='' OR writer_hash ~ '^[a-f0-9]{64}$'),
  retired boolean NOT NULL DEFAULT false,
  instance text COLLATE "C" NOT NULL DEFAULT '' CHECK(instance='' OR (writer_hash<>'' AND instance ~ '^[a-f0-9]{64}$')),
  archive_root bytea NOT NULL CHECK (octet_length(archive_root)=32),
  CHECK (intake_role <> archive_role AND intake_role <> close_role AND archive_role <> close_role),
  CHECK (NOT frozen OR slots = retained),
  CHECK (NOT frozen OR ended)
);
CREATE TABLE sv_box.roll (
  pin text COLLATE "C" NOT NULL REFERENCES sv_box.poll,
  voter text COLLATE "C" NOT NULL CHECK (voter ~ '^([a-f0-9]{128}){4}$'),
  PRIMARY KEY (pin,voter)
);
-- Immutable signed envelopes form the work queue. No sequence gaps from aborts.
CREATE TABLE sv_box.admission (
  pin text COLLATE "C" NOT NULL,
  slot bigint NOT NULL CHECK (slot BETWEEN 0 AND 4294967294),
  voter text COLLATE "C" NOT NULL,
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 4294967295),
  received bigint NOT NULL CHECK (received BETWEEN 0 AND 4294967295),
  packet text COLLATE "C" NOT NULL CHECK (octet_length(packet) BETWEEN 1 AND 1048576),
  tracker text COLLATE "C" NOT NULL CHECK (tracker ~ '^[a-f0-9]{64}$'),
  PRIMARY KEY (pin,slot),
  FOREIGN KEY (pin,voter) REFERENCES sv_box.roll,
  UNIQUE (pin,voter,revision)
);
-- Only the independent archive worker can install the retained receipt.
CREATE TABLE sv_box.evidence (
  pin text COLLATE "C" NOT NULL,
  slot bigint NOT NULL,
  receipt text COLLATE "C" NOT NULL,
  object_version text COLLATE "C" NOT NULL CHECK (octet_length(object_version) BETWEEN 1 AND 1024),
  body_hash bytea NOT NULL CHECK (octet_length(body_hash) = 32),
  PRIMARY KEY (pin,slot),
  FOREIGN KEY (pin,slot) REFERENCES sv_box.admission
);

-- The one clock this schema reads, in whole seconds. Only the schema owner can
-- replace it. The tests do, to step it back.
CREATE FUNCTION sv_box.clock() RETURNS bigint
LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  SELECT floor(extract(epoch FROM clock_timestamp()))::bigint
$$;

-- Read-only display time. Once latched, a backward clock cannot make the
-- election look open again. Never fold the roll or reserve a slot on this path.
CREATE FUNCTION sv_box.voting_time(p_pin text,p_writer text) RETURNS bigint
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p.ended THEN greatest(p.stops,sv_box.clock()) ELSE sv_box.clock() END
    FROM sv_box.poll p WHERE p.pin=p_pin AND NOT p.retired
    AND p.writer_hash=p_writer AND p.intake_role=session_user
$$;

-- Recheck the deployed key set against the authenticated pin on process start.
-- The sorted fold matches H("roll") and H("key",previous,modulus) in Lean.
CREATE FUNCTION sv_box.bound_poll(p_pin text)
RETURNS TABLE (opens bigint, stops bigint, eligible bigint, roll_hash text, writer_hash text, retained bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k text;
  root bytea := sha256(convert_to('SafeVote/box-1/roll','UTF8') || decode('00','hex'));
  prefix bytea := convert_to('SafeVote/box-1/key','UTF8') || decode('00','hex');
BEGIN
  SELECT p.opens,p.stops,p.writer_hash,p.retained INTO opens,stops,writer_hash,retained FROM sv_box.poll p
    WHERE p.pin=p_pin AND p.intake_role=session_user AND NOT p.retired;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown-election'; END IF;
  eligible := 0;
  FOR k IN SELECT r.voter FROM sv_box.roll r WHERE r.pin=p_pin ORDER BY r.voter LOOP
    root := sha256(prefix || root || decode(k,'hex'));
    eligible := eligible+1;
  END LOOP;
  roll_hash := encode(root,'hex');
  RETURN NEXT;
END $$;

CREATE FUNCTION sv_box.prefix(p_pin text,p_writer text) RETURNS TABLE(retained bigint,head bytea)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT p.retained,p.archive_root FROM sv_box.poll p WHERE p.pin=p_pin AND NOT p.retired
    AND p.writer_hash=p_writer AND session_user IN (p.intake_role,p.archive_role,p.close_role)
$$;

-- All intake replicas share replay protection. Only random values and expiry
-- times are needed here, never the issuer, voter key or ballot.
CREATE TABLE sv_box.used_nonce (
  pin text COLLATE "C" NOT NULL REFERENCES sv_box.poll,
  nonce bytea NOT NULL CHECK (octet_length(nonce)=32),
  expires bigint NOT NULL,
  PRIMARY KEY (pin,nonce)
);
CREATE INDEX used_nonce_expiry ON sv_box.used_nonce(pin, expires);
CREATE FUNCTION sv_box.consume_status(p_pin text,p_nonce bytea,p_second bigint,p_writer text DEFAULT '')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now bigint := sv_box.clock();
BEGIN
  PERFORM 1 FROM sv_box.poll p WHERE p.pin=p_pin AND p.intake_role=session_user AND NOT p.retired
    AND p.writer_hash=p_writer FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown-election'; END IF;
  IF p_second IS NULL OR p_second NOT BETWEEN v_now-90 AND v_now+90
    THEN RAISE EXCEPTION 'status-expired'; END IF;
  DELETE FROM sv_box.used_nonce WHERE pin=p_pin AND expires < v_now;
  INSERT INTO sv_box.used_nonce VALUES (p_pin,p_nonce,p_second+90) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid-status-proof'; END IF;
END $$;

-- A pending replacement suppresses the older receipt. The caller must not
-- mistake that receipt for evidence that the new packet has been retained.
CREATE FUNCTION sv_box.latest(p_pin text, p_voter text,p_writer text DEFAULT '')
RETURNS TABLE (packet text,receipt text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM sv_box.poll p JOIN sv_box.roll r ON p.pin=r.pin
      WHERE p.pin=p_pin AND p.intake_role=session_user AND NOT p.retired AND p.writer_hash=p_writer AND r.voter=p_voter)
    THEN RAISE EXCEPTION 'unknown-key'; END IF;
  RETURN QUERY SELECT CASE WHEN t.receipt IS NOT NULL THEN a.packet ELSE NULL END,t.receipt
    FROM sv_box.admission a LEFT JOIN sv_box.evidence t ON a.pin=t.pin AND a.slot=t.slot
    WHERE a.pin=p_pin AND a.voter=p_voter ORDER BY a.revision DESC LIMIT 1;
END $$;

-- The intake calls preflight on the authenticated snapshot and reserve after
-- Lean accepts it. Both repeat the same locked checks. Only reserve inserts.
-- A fresh preflight returns a tracker with no slot and releases the lock.
-- Canonical bytes and proof validity are checked again by the archive worker.
--
-- The deadline is a latch. Once this database has read its clock at the
-- deadline it reserves nothing more, whatever the clock reads later. The
-- outside-window refusal is returned in the last column and not raised: an
-- exception would undo the latch with the rest of the statement.
CREATE FUNCTION sv_box.admission_check(p_pin text, p_body text, p_signature text,p_writer text,p_write boolean)
RETURNS TABLE (slot bigint, received bigint, tracker text, receipt text, refusal text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  p sv_box.poll%ROWTYPE;
  old sv_box.admission%ROWTYPE;
  v_key text;
  v_rev bigint;
  v_second bigint;
  v_packet text;
  v_hash text;
BEGIN
  IF p_body IS NULL OR octet_length(p_body) > 1048059 OR
     p_signature IS NULL OR p_signature !~ '^([a-f0-9]{128}){4}$' THEN
    RAISE EXCEPTION 'invalid-envelope';
  END IF;
  v_key := p_body::json ->> 0;
  v_rev := (p_body::json ->> 1)::bigint;
  v_packet := '[' || p_body || ',"' || p_signature || '"]';
  v_hash := encode(sha256(convert_to('SafeVote/box-1/cast','UTF8') ||
    decode('00' || p_pin,'hex') || convert_to(p_body,'UTF8')), 'hex');
  SELECT * INTO p FROM sv_box.poll q
    WHERE q.pin = p_pin AND q.intake_role = session_user AND q.writer_hash=p_writer AND NOT q.retired FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown-election'; END IF;
  IF NOT EXISTS (SELECT 1 FROM sv_box.roll r WHERE r.pin = p_pin AND r.voter = v_key)
    THEN RAISE EXCEPTION 'unknown-key'; END IF;

  SELECT * INTO old FROM sv_box.admission a
    WHERE a.pin = p_pin AND a.voter = v_key AND a.revision = v_rev;
  IF FOUND THEN
    IF old.packet IS DISTINCT FROM v_packet THEN RAISE EXCEPTION 'revision-conflict'; END IF;
    RETURN QUERY SELECT old.slot, old.received, old.tracker,
      (SELECT t.receipt FROM sv_box.evidence t WHERE t.pin=p_pin AND t.slot=old.slot), NULL::text;
    RETURN;
  END IF;
  -- Never use transaction start time here. The lock wait can cross the deadline.
  v_second := sv_box.clock();
  IF v_second >= p.stops AND NOT p.ended THEN
    UPDATE sv_box.poll SET ended = true WHERE pin = p_pin;
    p.ended := true;
  END IF;
  IF p.ended OR p.frozen OR v_second < p.opens THEN
    RETURN QUERY SELECT NULL::bigint, NULL::bigint, NULL::text, NULL::text, 'outside-window'::text;
    RETURN;
  END IF;
  IF v_second < p.last_second OR p.slots >= 4294967295 THEN RAISE EXCEPTION 'invalid-clock-or-size'; END IF;
  IF v_rev IS NULL OR v_rev <> 1 + coalesce((SELECT max(a.revision) FROM sv_box.admission a
      WHERE a.pin=p_pin AND a.voter=v_key),0)
    THEN RAISE EXCEPTION 'revision-conflict'; END IF;
  IF p_write IS NOT TRUE THEN
    RETURN QUERY SELECT NULL::bigint, NULL::bigint, v_hash, NULL::text, NULL::text;
    RETURN;
  END IF;
  INSERT INTO sv_box.admission VALUES (p_pin,p.slots,v_key,v_rev,v_second,v_packet,v_hash);
  UPDATE sv_box.poll SET slots = slots + 1, last_second = v_second WHERE pin = p_pin;
  RETURN QUERY SELECT p.slots, v_second, v_hash, NULL::text, NULL::text;
END $$;

CREATE FUNCTION sv_box.preflight(p_pin text,p_body text,p_signature text,p_writer text DEFAULT '')
RETURNS TABLE (slot bigint, received bigint, tracker text, receipt text, refusal text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT * FROM sv_box.admission_check(p_pin,p_body,p_signature,p_writer,false)
$$;

CREATE FUNCTION sv_box.reserve(p_pin text,p_body text,p_signature text,p_writer text DEFAULT '')
RETURNS TABLE (slot bigint, received bigint, tracker text, receipt text, refusal text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT * FROM sv_box.admission_check(p_pin,p_body,p_signature,p_writer,true)
$$;

CREATE FUNCTION sv_box.next_packet(p_pin text,p_writer text DEFAULT '')
RETURNS TABLE (slot bigint, received bigint, tracker text, packet text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT a.slot,a.received,a.tracker,a.packet
    FROM sv_box.poll p JOIN sv_box.admission a ON a.pin=p.pin AND a.slot=p.retained
    WHERE p.pin=p_pin AND p.archive_role=session_user AND NOT p.frozen AND NOT p.retired AND p.writer_hash=p_writer
$$;

CREATE FUNCTION sv_box.confirm(p_pin text,p_slot bigint,p_signature text,p_version text,p_hash bytea,p_writer text DEFAULT '')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  p sv_box.poll%ROWTYPE;
  a sv_box.admission%ROWTYPE;
  ticket text;
  digest bytea;
BEGIN
  SELECT * INTO p FROM sv_box.poll
    WHERE pin=p_pin AND archive_role=session_user AND NOT retired AND writer_hash=p_writer FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown-election'; END IF;
  IF p_signature IS NULL OR p_signature !~ '^([a-f0-9]{128}){4}$' THEN RAISE EXCEPTION 'invalid-signature'; END IF;
  SELECT * INTO a FROM sv_box.admission WHERE pin=p_pin AND slot=p_slot;
  IF NOT FOUND OR p_slot > p.retained THEN RAISE EXCEPTION 'out-of-order'; END IF;
  ticket := format('["%s","%s","%s","%s","%s"]',p_pin,p_slot,a.received,a.tracker,p_signature);
  digest := sha256(convert_to('["cast",' || a.packet || ',' || ticket || ']' || chr(10),'UTF8'));
  IF digest IS DISTINCT FROM p_hash THEN RAISE EXCEPTION 'archive-mismatch'; END IF;
  IF p_slot < p.retained THEN
    IF NOT EXISTS (SELECT 1 FROM sv_box.evidence t WHERE t.pin=p_pin AND t.slot=p_slot
      AND t.receipt=ticket AND t.object_version=p_version AND t.body_hash=digest)
      THEN RAISE EXCEPTION 'conflicting-archive'; END IF;
    RETURN;
  END IF;
  INSERT INTO sv_box.evidence VALUES(p_pin,p_slot,ticket,p_version,digest);
  UPDATE sv_box.poll SET retained = retained + 1,
    archive_root=sha256(archive_root || int8send(p_slot) || digest || sha256(convert_to(p_version,'UTF8')))
    WHERE pin = p_pin;
END $$;

-- A freeze that reads the clock at the deadline stores the latch, also when it
-- must wait for the archive. That refusal is returned and not raised, as above.
CREATE FUNCTION sv_box.freeze(p_pin text,p_writer text DEFAULT '')
RETURNS TABLE (slots bigint, refusal text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE p sv_box.poll%ROWTYPE;
BEGIN
  SELECT * INTO p FROM sv_box.poll q
    WHERE q.pin=p_pin AND q.close_role=session_user AND NOT q.retired AND q.writer_hash=p_writer FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown-election'; END IF;
  IF sv_box.clock() < p.stops THEN RAISE EXCEPTION 'still-open'; END IF;
  IF p.retained <> p.slots THEN
    UPDATE sv_box.poll SET ended = true WHERE pin = p_pin;
    RETURN QUERY SELECT p.slots, 'archive-pending'::text;
    RETURN;
  END IF;
  UPDATE sv_box.poll SET ended = true, frozen = true WHERE pin = p_pin;
  RETURN QUERY SELECT p.slots, NULL::text;
END $$;

CREATE FUNCTION sv_box.frozen_page(p_pin text, p_from bigint)
RETURNS TABLE (slot bigint, object_version text, body_hash bytea)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT t.slot,t.object_version,t.body_hash FROM sv_box.evidence t
    JOIN sv_box.poll p ON p.pin=t.pin
    WHERE t.pin=p_pin AND p.close_role=session_user AND p.frozen AND t.slot>=p_from
    ORDER BY t.slot LIMIT 512
$$;
REVOKE ALL ON ALL TABLES IN SCHEMA sv_box FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA sv_box FROM PUBLIC;
COMMIT;
