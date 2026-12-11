-- Test-mode Format 2 only. Install as a dedicated owner. Use a distinct,
-- non-owner login for each tenant, never SET ROLE on a shared login. Give
-- application roles only the rights in grantFormat2. Lean checks evidence
-- outside transactions and checks the clock sample under the election lock.
BEGIN;
CREATE SCHEMA sv_format2;
REVOKE ALL ON SCHEMA sv_format2 FROM PUBLIC;

CREATE TABLE sv_format2.election (
  tenant name NOT NULL DEFAULT session_user,
  definition text COLLATE "C" NOT NULL CHECK (definition ~ '^[0-9a-f]{64}$'),
  code text COLLATE "C" NOT NULL CHECK (code ~ '^[0-9a-f]{64}$'),
  -- Fresh installations only. Never infer ordinary operation for a legacy row.
  custody text COLLATE "C" NOT NULL CHECK (custody = 'ordinary' OR custody ~ '^[0-9a-f]{64}$'),
  -- Only the signed manual rehearsal has no wall-clock interval.
  opens bigint,
  closes bigint,
  -- These two fields are set only by the existing migration owner, after a
  -- stopped cross-store verification. No writer function can set either.
  activation_size integer,
  activation_digest text COLLATE "C",
  CHECK ((activation_size IS NULL AND activation_digest IS NULL) OR
         (activation_size IS NOT NULL AND activation_digest IS NOT NULL AND custody <> 'ordinary' AND
          activation_size BETWEEN 2 AND 256 AND activation_digest ~ '^[0-9a-f]{64}$')),
  high bigint NOT NULL DEFAULT 0 CHECK (high BETWEEN 0 AND 9007199254740991),
  CHECK ((opens IS NULL AND closes IS NULL AND high=0) OR
         (opens IS NOT NULL AND closes IS NOT NULL AND
          0 <= opens AND opens < closes AND closes <= 9007199254740991)),
  PRIMARY KEY (tenant,definition,code)
);

CREATE TABLE sv_format2.history (
  tenant name NOT NULL DEFAULT session_user,
  definition text COLLATE "C" NOT NULL,
  code text COLLATE "C" NOT NULL,
  size integer NOT NULL CHECK (size BETWEEN 1 AND 256),
  root text COLLATE "C" NOT NULL CHECK (root ~ '^[0-9a-f]{64}$'),
  history bytea NOT NULL CHECK (octet_length(history) BETWEEN 1 AND 16777216),
  PRIMARY KEY (tenant,definition,code,size),
  FOREIGN KEY (tenant,definition,code) REFERENCES sv_format2.election
);

CREATE TABLE sv_format2.slots (
  tenant name NOT NULL DEFAULT session_user,
  definition text COLLATE "C" NOT NULL,
  code text COLLATE "C" NOT NULL,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 255),
  payload bytea NOT NULL CHECK (octet_length(payload) BETWEEN 1 AND 16777216),
  credential bytea NOT NULL CHECK (octet_length(credential) <= 1048576),
  note bytea CHECK (octet_length(note) BETWEEN 1 AND 1048576),
  CHECK (octet_length(credential) = 0 OR octet_length(payload) <= 1048576),
  PRIMARY KEY (tenant,definition,code,position),
  FOREIGN KEY (tenant,definition,code,position) REFERENCES sv_format2.history
);
-- A hash locates a candidate. Only equality of both complete byte strings
-- permits a retry. A collision fails closed at insertion, never overwrites.
CREATE UNIQUE INDEX slot_identity ON sv_format2.slots
  (tenant,definition,code,sha256(payload),sha256(credential));
CREATE UNIQUE INDEX one_pending ON sv_format2.slots
  (tenant,definition,code) WHERE note IS NULL;

CREATE TABLE sv_format2.frozen (
  tenant name NOT NULL DEFAULT session_user,
  definition text COLLATE "C" NOT NULL,
  code text COLLATE "C" NOT NULL,
  size integer NOT NULL,
  root text COLLATE "C" NOT NULL CHECK (root ~ '^[0-9a-f]{64}$'),
  close_id text COLLATE "C",
  history_digest text COLLATE "C",
  CHECK ((close_id IS NULL AND history_digest IS NULL) OR
         (close_id IS NOT NULL AND history_digest IS NOT NULL AND
          close_id ~ '^[0-9a-f]{64}$' AND history_digest ~ '^[0-9a-f]{64}$')),
  PRIMARY KEY (tenant,definition,code),
  FOREIGN KEY (tenant,definition,code,size) REFERENCES sv_format2.history
);

CREATE TABLE sv_format2.journal (
  tenant name NOT NULL DEFAULT session_user,
  definition text COLLATE "C" NOT NULL,
  code text COLLATE "C" NOT NULL,
  stage text COLLATE "C" NOT NULL CHECK (stage ~ '^[a-z-]{1,32}$'),
  request bytea NOT NULL CHECK (octet_length(request) BETWEEN 1 AND 16778240),
  response bytea NOT NULL CHECK (octet_length(response) BETWEEN 1 AND 16777216),
  PRIMARY KEY (tenant,definition,code,stage),
  FOREIGN KEY (tenant,definition,code) REFERENCES sv_format2.frozen
);

-- The read policy and the write functions bind to the authenticated login,
-- not a caller argument, GUC or inherited role. No table writes are granted.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['election','history','slots','frozen','journal'] LOOP
    EXECUTE format('ALTER TABLE sv_format2.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY own_rows ON sv_format2.%I FOR SELECT USING (tenant=session_user)', t);
  END LOOP;
END
$$;

CREATE FUNCTION sv_format2.provision(d text, c text, n integer, r text, h bytea,
                                     start_at bigint DEFAULT NULL, stop_at bigint DEFAULT NULL,
                                     custody_id text DEFAULT 'ordinary')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  -- The supervised writer lacks both ordinary close grants. This gate also
  -- covers calls that omit custody_id and select its ordinary default.
  IF custody_id = 'ordinary' AND NOT (
    has_function_privilege(session_user, 'sv_format2.freeze(text,text,integer,text)', 'EXECUTE')
    AND has_function_privilege(session_user, 'sv_format2.save(text,text,text,bytea,bytea)', 'EXECUTE'))
    THEN RAISE EXCEPTION 'custody-unsupported'; END IF;
  -- A transferred election keeps its original key permanently reserved.
  INSERT INTO sv_format2.election(definition,code,opens,closes,custody)
    VALUES(d,c,start_at,stop_at,custody_id) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'election-exists'; END IF;
  INSERT INTO sv_format2.history(definition,code,size,root,history) VALUES(d,c,n,r,h);
END
$$;

-- Hold exactly one election row until the transaction ends. The caller
-- uses READ COMMITTED so subsequent reads see the previous lock holder.
CREATE FUNCTION sv_format2.lock_election(d text, c text)
RETURNS sv_format2.election LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE locked sv_format2.election;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed'
    THEN RAISE EXCEPTION 'invalid-isolation'; END IF;
  SELECT * INTO locked FROM sv_format2.election
    WHERE tenant=session_user AND definition=d AND code=c FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wrong-election'; END IF;
  -- A transfer moves every history but leaves the source election row.
  -- Use a fresh statement after waiting for the lock so a former writer
  -- cannot complete a reservation that now belongs to its successor.
  IF NOT EXISTS (SELECT FROM sv_format2.history
    WHERE tenant=session_user AND definition=d AND code=c)
    THEN RAISE EXCEPTION 'writer-retired'; END IF;
  RETURN locked;
END
$$;

-- Only the migration owner can replace this clock in a disposable test
-- cluster. Neither a client timestamp nor transaction start time is used.
CREATE FUNCTION sv_format2.clock() RETURNS bigint LANGUAGE sql VOLATILE
  SET search_path=pg_catalog,pg_temp AS $$
  SELECT floor(extract(epoch FROM clock_timestamp()))::bigint
$$;

CREATE TYPE sv_format2.observation AS (
  prior bigint, observed bigint, high bigint, allowed boolean
);

-- A direct SQL write must obey the same fence. Return its exact observation
-- so Lean can check the decision before the application commits. Refusals
-- return normally, preserving the high-water mark even without a new slot.
CREATE FUNCTION sv_format2.observe_window(d text, c text, freezing boolean)
RETURNS sv_format2.observation LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE locked sv_format2.election; result sv_format2.observation;
BEGIN
  locked := sv_format2.lock_election(d,c);
  -- A guarded cutoff observation commits independently of freeze intent.
  -- This routine only advances the observed time and never freezes the poll.
  IF locked.opens IS NULL THEN RETURN (0::bigint,0::bigint,0::bigint,true); END IF;
  result.prior := locked.high;
  result.observed := sv_format2.clock();
  IF result.observed IS NULL OR result.observed NOT BETWEEN 0 AND 9007199254740991
    THEN RAISE EXCEPTION 'invalid-clock'; END IF;
  result.high := greatest(locked.high,result.observed);
  IF result.high > locked.high THEN
    UPDATE sv_format2.election SET high=result.high
      WHERE tenant=session_user AND definition=d AND code=c;
  END IF;
  IF freezing THEN
    result.allowed := result.observed >= locked.closes AND NOT EXISTS (
      SELECT FROM sv_format2.slots WHERE tenant=session_user AND definition=d AND code=c AND note IS NULL);
  ELSE
    result.allowed := locked.opens <= result.observed AND result.observed < locked.closes
      AND locked.high <= result.observed;
  END IF;
  RETURN result;
END
$$;

-- Check the fence again for direct calls to the granted write functions.
CREATE FUNCTION sv_format2.writable(d text, c text, n integer, operation text, r text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE locked sv_format2.election; latest record; refusal text;
BEGIN
  locked := sv_format2.lock_election(d,c);
  SELECT size,root INTO latest FROM sv_format2.history
    WHERE tenant=session_user AND definition=d AND code=c ORDER BY size DESC LIMIT 1;
  IF EXISTS (SELECT FROM sv_format2.frozen WHERE tenant=session_user AND definition=d AND code=c)
    THEN refusal := 'recording-frozen';
  ELSIF n IS DISTINCT FROM latest.size OR
        (operation IN ('freeze','freeze_guarded') AND r IS DISTINCT FROM latest.root)
    THEN refusal := 'stale-head';
  ELSIF operation <> 'complete' AND EXISTS (SELECT FROM sv_format2.slots
    WHERE tenant=session_user AND definition=d AND code=c AND note IS NULL)
    THEN refusal := 'recording-pending';
  ELSE RETURN true;
  END IF;
  -- A scheduled claim must commit its observation even when the position
  -- was stale or occupied. Completing a prior reservation has no new clock.
  IF locked.opens IS NOT NULL AND operation IN ('reserve','freeze') THEN RETURN false; END IF;
  RAISE EXCEPTION '%', refusal;
END
$$;

CREATE FUNCTION sv_format2.reserve(d text, c text, n integer, p bytea, cred bytea)
RETURNS sv_format2.observation LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE result sv_format2.observation;
BEGIN
  result := sv_format2.observe_window(d,c,false);
  IF NOT result.allowed THEN RETURN result; END IF;
  result.allowed := sv_format2.writable(d,c,n,'reserve');
  IF NOT result.allowed THEN RETURN result; END IF;
  INSERT INTO sv_format2.slots(definition,code,position,payload,credential) VALUES(d,c,n,p,cred);
  RETURN result;
END
$$;

CREATE FUNCTION sv_format2.complete(d text, c text, n integer, p bytea, cred bytea,
                                    signed_note bytea, r text, h bytea)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM sv_format2.writable(d,c,n,'complete');
  UPDATE sv_format2.slots SET note=signed_note
    WHERE tenant=session_user AND definition=d AND code=c AND position=n
      AND payload=p AND credential=cred AND note IS NULL AND signed_note IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'damaged-history'; END IF;
  INSERT INTO sv_format2.history(definition,code,size,root,history) VALUES(d,c,n+1,r,h);
END
$$;

CREATE FUNCTION sv_format2.freeze(d text, c text, n integer, r text)
RETURNS sv_format2.observation LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE locked sv_format2.election; result sv_format2.observation;
BEGIN
  locked := sv_format2.lock_election(d,c);
  IF locked.custody IS DISTINCT FROM 'ordinary'
    THEN RAISE EXCEPTION 'custody-unsupported'; END IF;
  result := sv_format2.observe_window(d,c,true);
  IF NOT result.allowed THEN RETURN result; END IF;
  result.allowed := sv_format2.writable(d,c,n,'freeze',r);
  IF NOT result.allowed THEN RETURN result; END IF;
  INSERT INTO sv_format2.frozen(definition,code,size,root) VALUES(d,c,n,r);
  RETURN result;
END
$$;

-- The coordinator checks independent freeze intent. The public journal ID
-- identifies the required custody binding but cannot prove that intent.
-- Reuse the committed cutoff observation so recovery never resamples time.
CREATE FUNCTION sv_format2.freeze_guarded(d text, c text, n integer, r text, custody_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE locked sv_format2.election;
BEGIN
  locked := sv_format2.lock_election(d,c);
  IF locked.custody = 'ordinary' OR locked.custody IS DISTINCT FROM custody_id
    THEN RAISE EXCEPTION 'custody-mismatch'; END IF;
  IF locked.closes IS NOT NULL AND locked.high < locked.closes
    THEN RAISE EXCEPTION 'still-open'; END IF;
  PERFORM sv_format2.writable(d,c,n,'freeze_guarded',r);
  INSERT INTO sv_format2.frozen(definition,code,size,root) VALUES(d,c,n,r);
END
$$;

CREATE FUNCTION sv_format2.save(d text, c text, st text, req bytea, reply bytea)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE locked sv_format2.election;
BEGIN
  locked := sv_format2.lock_election(d,c);
  IF locked.custody IS DISTINCT FROM 'ordinary'
    THEN RAISE EXCEPTION 'custody-unsupported'; END IF;
  -- A mixed restore can pair an ordinary election with a guarded freeze.
  -- Never add an ordinary close stage to an independently bound journal.
  IF EXISTS (SELECT FROM sv_format2.frozen WHERE tenant=session_user AND definition=d AND code=c
             AND (close_id IS NOT NULL OR history_digest IS NOT NULL))
    THEN RAISE EXCEPTION 'custody-mismatch'; END IF;
  INSERT INTO sv_format2.journal(definition,code,stage,request,response) VALUES(d,c,st,req,reply);
END
$$;

-- Private helper. Both writer operations take the same election lock and
-- recheck the exact bytes pinned at binding, without resampling the clock.
CREATE FUNCTION sv_format2.guarded_head(d text, c text, n integer, r text,
                                        custody_id text, ledger_id text, binding boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE locked sv_format2.election; latest record; marker sv_format2.frozen;
BEGIN
  locked := sv_format2.lock_election(d,c);
  IF locked.custody = 'ordinary' OR locked.custody IS DISTINCT FROM custody_id
     OR ledger_id IS NULL OR ledger_id !~ '^[0-9a-f]{64}$'
     OR (locked.closes IS NOT NULL AND locked.high < locked.closes)
     OR EXISTS (SELECT FROM sv_format2.slots
                WHERE tenant=session_user AND definition=d AND code=c AND note IS NULL)
    THEN RAISE EXCEPTION 'custody-mismatch'; END IF;
  SELECT size,root,encode(sha256(history),'hex') AS digest INTO latest FROM sv_format2.history
    WHERE tenant=session_user AND definition=d AND code=c ORDER BY size DESC LIMIT 1;
  SELECT * INTO marker FROM sv_format2.frozen WHERE tenant=session_user AND definition=d AND code=c;
  IF NOT FOUND OR marker.size IS DISTINCT FROM n OR marker.root IS DISTINCT FROM r
     OR latest.size IS DISTINCT FROM n OR latest.root IS DISTINCT FROM r
     OR ((NOT binding OR marker.close_id IS NOT NULL) AND
         (marker.close_id IS DISTINCT FROM ledger_id OR marker.history_digest IS DISTINCT FROM latest.digest))
    THEN RAISE EXCEPTION 'custody-mismatch'; END IF;
  RETURN latest.digest;
END
$$;

-- The supervisor authorizes a fresh independent ledger first. A retry may
-- only confirm the identical binding before the first journal insertion.
CREATE FUNCTION sv_format2.bind_guarded(d text, c text, n integer, r text,
                                        custody_id text, ledger_id text, digest text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF sv_format2.guarded_head(d,c,n,r,custody_id,ledger_id,true) IS DISTINCT FROM digest
    THEN RAISE EXCEPTION 'custody-mismatch'; END IF;
  IF EXISTS (SELECT FROM sv_format2.journal WHERE tenant=session_user AND definition=d AND code=c)
    THEN RAISE EXCEPTION 'custody-mismatch'; END IF;
  UPDATE sv_format2.frozen SET close_id=ledger_id, history_digest=digest
    WHERE tenant=session_user AND definition=d AND code=c AND close_id IS NULL;
END
$$;

-- Private helpers. Older two- and four-stage installations have the same
-- writer signatures. The adapter checks for both helpers before use.
CREATE FUNCTION sv_format2.guarded_close_stages() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT ARRAY['freeze','voting','canvass','close-witness','guardians','counts','count-witness']::text[]
$$;

-- These limits mirror close-custody.ts. The independent ledger and Lean
-- establish the winner. SQL enforces only the binding, order and framing.
CREATE FUNCTION sv_format2.guarded_stage_valid(st text, req bytea, reply bytea) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog,pg_temp AS $$
  SELECT CASE
    WHEN st='freeze' THEN octet_length(req) BETWEEN 1 AND 16778240 AND reply=decode('01','hex')
    WHEN st IN ('voting','canvass') THEN octet_length(req) BETWEEN 1 AND 1049600
                                      AND octet_length(reply) BETWEEN 1 AND 1114119
    WHEN st IN ('close-witness','count-witness') THEN octet_length(req) BETWEEN 1 AND 1342
                                                   AND octet_length(reply) BETWEEN 1 AND 1048576
    WHEN st IN ('guardians','counts') THEN octet_length(req) BETWEEN 1 AND 16778240
                                        AND octet_length(reply) BETWEEN 1 AND 16777216
    ELSE false END
$$;

CREATE FUNCTION sv_format2.save_guarded(d text, c text, n integer, r text,
                                        custody_id text, ledger_id text, st text,
                                        req bytea, reply bytea)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  stages CONSTANT text[] := sv_format2.guarded_close_stages();
  next_stage integer := array_position(stages,st);
  valid boolean;
BEGIN
  PERFORM sv_format2.guarded_head(d,c,n,r,custody_id,ledger_id,false);
  IF next_stage IS NULL OR req IS NULL OR reply IS NULL
    THEN RAISE EXCEPTION 'custody-mismatch'; END IF;

  -- Validate the entire proposed prefix, including rows recovered from a
  -- backup. A count alone cannot detect a skipped or substituted stage.
  SELECT array_agg(stage ORDER BY array_position(stages,stage)) = stages[1:next_stage]
     AND bool_and(sv_format2.guarded_stage_valid(stage,request,response))
    INTO valid FROM (
      (SELECT stage,request,response FROM sv_format2.journal
         WHERE tenant=session_user AND definition=d AND code=c LIMIT cardinality(stages))
      UNION ALL SELECT st,req,reply
    ) AS proposed;
  IF valid IS NOT TRUE THEN RAISE EXCEPTION 'custody-mismatch'; END IF;
  INSERT INTO sv_format2.journal(definition,code,stage,request,response) VALUES(d,c,st,req,reply);
END
$$;

REVOKE ALL ON ALL TABLES IN SCHEMA sv_format2 FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA sv_format2 FROM PUBLIC;
COMMIT;
