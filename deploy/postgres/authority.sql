-- Install in an independent PostgreSQL database, never on a ballot replica.
-- The migration owner operates the stop and promotion ceremony. Three
-- separate service roles have only the function grants in authority-grants.sql.
BEGIN;
CREATE SCHEMA sv_guard;
REVOKE ALL ON SCHEMA sv_guard FROM PUBLIC;
CREATE TABLE sv_guard.writer (
  pin text COLLATE "C" PRIMARY KEY CHECK(pin ~ '^[a-f0-9]{64}$'),
  generation bigint NOT NULL CHECK(generation BETWEEN 1 AND 4294967295),
  binding text COLLATE "C" NOT NULL CHECK(binding ~ '^[a-f0-9]{64}$'),
  stopped boolean NOT NULL DEFAULT false,
  -- Monotone across writer generations, even before a staged target is enabled.
  ended boolean NOT NULL DEFAULT false,
  successor text COLLATE "C",
  challenge text COLLATE "C",
  retained bigint NOT NULL DEFAULT 0 CHECK(retained BETWEEN 0 AND 4294967295),
  head bytea NOT NULL CHECK(octet_length(head)=32),
  intent bytea CHECK(octet_length(intent) BETWEEN 1 AND 1048577),
  CHECK ((stopped AND successor IS NOT NULL AND challenge IS NOT NULL) OR
    (NOT stopped AND successor IS NULL AND challenge IS NULL))
);
CREATE TABLE sv_guard.record (
  pin text COLLATE "C" REFERENCES sv_guard.writer,
  slot bigint NOT NULL,
  body_hash bytea NOT NULL CHECK(octet_length(body_hash)=32),
  object_version text COLLATE "C" NOT NULL CHECK(octet_length(object_version) BETWEEN 1 AND 1024),
  head bytea NOT NULL CHECK(octet_length(head)=32),
  PRIMARY KEY(pin,slot)
);
CREATE TABLE sv_guard.transition (
  pin text COLLATE "C" REFERENCES sv_guard.writer,
  generation bigint NOT NULL,
  certificate text NOT NULL,
  instance text COLLATE "C" NOT NULL,
  binding text COLLATE "C" NOT NULL,
  PRIMARY KEY(pin,generation), UNIQUE(pin,binding)
);
-- Held across each primary operation. A stop waits for admitted calls to
-- complete. A disconnected authority fails closed at the application layer.
-- The lock is taken first and the prefix is read by a second statement. One
-- statement that waited for a retention would lock the new row version beside
-- the record it had joined to the old one, and return no previous head.
CREATE FUNCTION sv_guard.enter(p_pin text,p_token bytea)
RETURNS TABLE(retained bigint,head bytea,previous_head bytea) LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM 1 FROM sv_guard.writer p WHERE p.pin=p_pin
    AND p.binding=encode(sha256(p_token),'hex') AND NOT p.stopped FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'writer-fenced'; END IF;
  RETURN QUERY SELECT p.retained,p.head,CASE WHEN p.retained=1 THEN sha256(decode(p.pin,'hex')) ELSE r.head END
    FROM sv_guard.writer p LEFT JOIN sv_guard.record r ON r.pin=p.pin AND r.slot=p.retained-2
    WHERE p.pin=p_pin;
END $$;
-- Retain only short-lived random status nonces in the authority so a new
-- primary can reject replays immediately without a post-handoff blackout.
CREATE TABLE sv_guard.used_nonce (
  pin text COLLATE "C" REFERENCES sv_guard.writer,
  nonce bytea NOT NULL CHECK(octet_length(nonce)=32),
  expires bigint NOT NULL,
  PRIMARY KEY(pin,nonce)
);
CREATE INDEX used_nonce_expiry ON sv_guard.used_nonce(pin,expires);
CREATE FUNCTION sv_guard.consume_status(p_pin text,p_token bytea,p_nonce bytea,p_second bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_now bigint;
BEGIN
  PERFORM * FROM sv_guard.enter(p_pin,p_token);
  v_now := floor(extract(epoch FROM clock_timestamp()))::bigint;
  IF p_second IS NULL OR p_second NOT BETWEEN v_now-90 AND v_now+90
    THEN RAISE EXCEPTION 'status-expired'; END IF;
  DELETE FROM sv_guard.used_nonce WHERE pin=p_pin AND expires<v_now;
  INSERT INTO sv_guard.used_nonce VALUES(p_pin,p_nonce,p_second+90) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid-status-proof'; END IF;
END $$;
-- Persist the first proposed signed row before any remote PUT. This is a
-- private write intent, never a voter receipt. Different PSS salts may race.
CREATE FUNCTION sv_guard.offer(p_pin text,p_token bytea,p_slot bigint,p_row bytea)
RETURNS bytea LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE p sv_guard.writer%ROWTYPE;
BEGIN
  SELECT * INTO p FROM sv_guard.writer WHERE pin=p_pin AND
    binding=encode(sha256(p_token),'hex') AND NOT stopped FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'writer-fenced'; END IF;
  IF p.retained <> p_slot OR p_row IS NULL THEN RAISE EXCEPTION 'wrong-authority-slot'; END IF;
  IF p.intent IS NOT NULL THEN RETURN p.intent; END IF;
  UPDATE sv_guard.writer SET intent=p_row WHERE pin=p_pin;
  RETURN p_row;
END $$;
-- The durable authority prefix advances before a receipt is visible to intake.
CREATE FUNCTION sv_guard.retain(p_pin text,p_token bytea,p_slot bigint,p_version text,p_hash bytea)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE p sv_guard.writer%ROWTYPE;
  next_head bytea;
BEGIN
  SELECT * INTO p FROM sv_guard.writer WHERE pin=p_pin AND
    binding=encode(sha256(p_token),'hex') AND NOT stopped FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'writer-fenced'; END IF;
  IF p_slot < p.retained AND EXISTS(SELECT 1 FROM sv_guard.record WHERE pin=p_pin
      AND slot=p_slot AND object_version=p_version AND body_hash=p_hash) THEN RETURN; END IF;
  IF p_slot <> p.retained OR p.intent IS NULL OR sha256(p.intent) IS DISTINCT FROM p_hash
    THEN RAISE EXCEPTION 'authority-archive-conflict'; END IF;
  next_head := sha256(p.head || int8send(p_slot) || p_hash || sha256(convert_to(p_version,'UTF8')));
  INSERT INTO sv_guard.record VALUES(p_pin,p_slot,p_hash,p_version,next_head);
  UPDATE sv_guard.writer SET intent=NULL, retained=retained+1, head=next_head WHERE pin=p_pin;
END $$;
CREATE FUNCTION sv_guard.observation(p_pin text) RETURNS TABLE(
  generation bigint, stopped boolean, successor text, challenge text, retained bigint, head bytea,
  pending boolean) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT generation,stopped,successor,challenge,retained,head,intent IS NOT NULL
    FROM sv_guard.writer WHERE pin=p_pin
$$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA sv_guard FROM PUBLIC;
COMMIT;
