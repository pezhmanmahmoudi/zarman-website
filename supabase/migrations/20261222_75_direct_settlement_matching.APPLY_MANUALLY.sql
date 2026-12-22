-- Direct settlement between customers in opposite directions (Pezhman, 22 Dec 2026).
--
-- A Toman payer (the "anchor") is matched with one or more AUD payers whose
-- recipients are in Iran. The anchor pays those recipients directly (and the rest,
-- if any, to our own Toman account); after the anchor's payment is verified, each
-- AUD payer pays the anchor's Australian recipient directly (and any rest to our
-- AUD account). Every request still follows the usual three admin steps.
--
-- Accounting: two transit accounts, "Direct settlement (AUD)" and "Direct
-- settlement (IRT)", collect and pay the matched amounts so the trades, profit and
-- WAC are recorded exactly as before. Money that really reached or left one of our
-- own accounts is recorded as a transfer to or from the transit account, so each
-- transit account returns to zero once the match is complete and every real bank
-- account matches its statement.
--
-- Safety rules:
-- * A request can belong to one match only, ever (prevents double payment).
-- * International payment requests (institution payments), express requests and
--   requests of the same customer are never matched.
-- * An AUD payer is approved only after the anchor's payment is verified.
-- * A matched request cannot be cancelled by the customer while the match is active.
-- Installation does not change existing requests, payments or ledger rows.
BEGIN;

ALTER TABLE public.bank_accounts ADD COLUMN IF NOT EXISTS account_type text;
ALTER TABLE public.bank_accounts ADD COLUMN IF NOT EXISTS country text;
ALTER TABLE public.bank_accounts ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;
ALTER TABLE public.bank_accounts ADD COLUMN IF NOT EXISTS direct_settlement boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS bank_accounts_direct_settlement_currency
  ON public.bank_accounts(currency) WHERE direct_settlement;
INSERT INTO public.bank_accounts(id,account_name,currency,account_type,country,is_active,direct_settlement)
SELECT gen_random_uuid(),v.account_name,v.currency,'transit',v.country,true,true
FROM (VALUES ('Direct settlement (AUD)','AUD','Australia'),('Direct settlement (IRT)','IRT','Iran')) v(account_name,currency,country)
WHERE NOT EXISTS(SELECT 1 FROM public.bank_accounts b WHERE b.direct_settlement AND b.currency=v.currency);
ALTER TABLE public.ledger ADD COLUMN IF NOT EXISTS notes text;

CREATE TABLE IF NOT EXISTS public.exchange_request_matches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  anchor_request_id uuid NOT NULL REFERENCES public.exchange_requests(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','settled','released')),
  command_key uuid NOT NULL UNIQUE,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz, released_by uuid REFERENCES auth.users(id), release_reason text,
  settled_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.exchange_request_match_members (
  match_id uuid NOT NULL REFERENCES public.exchange_request_matches(id) ON DELETE CASCADE,
  -- UNIQUE: a request is never offered again once it has been in a match.
  request_id uuid NOT NULL UNIQUE REFERENCES public.exchange_requests(id) ON DELETE CASCADE,
  role text NOT NULL CHECK(role IN ('anchor','counterpart')),
  position integer NOT NULL,
  funded_at timestamptz,
  shortfall_ledger_id uuid,
  PRIMARY KEY(match_id,request_id)
);
CREATE TABLE IF NOT EXISTS public.exchange_request_match_legs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id uuid NOT NULL REFERENCES public.exchange_request_matches(id) ON DELETE CASCADE,
  payer_request_id uuid NOT NULL REFERENCES public.exchange_requests(id) ON DELETE CASCADE,
  -- NULL: the leg goes to our own account (the payer request's own payment details).
  payee_request_id uuid REFERENCES public.exchange_requests(id) ON DELETE CASCADE,
  currency text NOT NULL CHECK(currency IN ('AUD','IRT')),
  amount numeric NOT NULL CHECK(amount>0),
  position integer NOT NULL,
  account_snapshot jsonb NOT NULL CHECK(jsonb_typeof(account_snapshot)='object'),
  verified_at timestamptz, verified_by uuid REFERENCES auth.users(id),
  received_account_id uuid REFERENCES public.bank_accounts(id), ledger_id uuid,
  CHECK(payee_request_id IS NULL OR payee_request_id<>payer_request_id)
);
-- Which transfer a bank receipt proves. One file may show several transfers.
CREATE TABLE IF NOT EXISTS public.exchange_request_match_leg_receipts (
  leg_id uuid NOT NULL REFERENCES public.exchange_request_match_legs(id) ON DELETE CASCADE,
  receipt_id uuid NOT NULL REFERENCES public.exchange_request_receipts(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(leg_id,receipt_id)
);
CREATE INDEX IF NOT EXISTS exchange_request_match_leg_receipts_receipt ON public.exchange_request_match_leg_receipts(receipt_id);
CREATE INDEX IF NOT EXISTS exchange_request_match_legs_payer ON public.exchange_request_match_legs(payer_request_id);
CREATE INDEX IF NOT EXISTS exchange_request_match_legs_payee ON public.exchange_request_match_legs(payee_request_id);
CREATE INDEX IF NOT EXISTS exchange_request_matches_anchor ON public.exchange_request_matches(anchor_request_id);
ALTER TABLE public.exchange_request_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exchange_request_match_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exchange_request_match_legs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exchange_request_match_leg_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.exchange_request_matches,public.exchange_request_match_members,public.exchange_request_match_legs,public.exchange_request_match_leg_receipts FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.exchange_request_matches,public.exchange_request_match_members,public.exchange_request_match_legs,public.exchange_request_match_leg_receipts TO service_role;

-- Account details another customer sees: only holder name, bank and numbers.
CREATE OR REPLACE FUNCTION public.exchange_request_match_recipient_account(p_request public.exchange_requests) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'account_name',NULLIF(btrim(COALESCE(s->>'account_name',s->>'full_name',s->>'label','')),''),
    'bank_name',NULLIF(btrim(COALESCE(s->>'bank_name','')),''),
    'bsb',CASE WHEN p_request.quote->>'recipient_currency'='AUD' THEN NULLIF(btrim(COALESCE(s->>'bsb','')),'') END,
    'account_number',NULLIF(btrim(COALESCE(s->>'account_number',s->>'irt_account_number','')),''),
    'iban',CASE WHEN p_request.quote->>'recipient_currency'='IRT' THEN NULLIF(upper(replace(COALESCE(s->>'shaba_number',s->>'iban',''),' ','')),'') END,
    'card_number',CASE WHEN p_request.quote->>'recipient_currency'='IRT' THEN NULLIF(btrim(COALESCE(s->>'card_number','')),'') END))
  FROM (SELECT COALESCE(p_request.quote->'recipient_snapshot','{}'::jsonb) AS s) x;
$$;

-- One rule for both directions. Returns a reason when the request cannot be
-- matched, NULL when it can.
CREATE OR REPLACE FUNCTION public.exchange_request_match_ineligibility(p_request public.exchange_requests,p_role text) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE q jsonb:=p_request.quote; a jsonb:=public.exchange_request_match_recipient_account(p_request);
BEGIN
  IF EXISTS(SELECT 1 FROM public.exchange_request_match_members WHERE request_id=p_request.id) THEN
    RETURN 'already used in a direct settlement'; END IF;
  IF NULLIF(btrim(COALESCE(q->>'institution_name','')),'') IS NOT NULL OR NULLIF(btrim(COALESCE(q->>'payment_link','')),'') IS NOT NULL THEN
    RETURN 'international payments are settled through our account only'; END IF;
  IF COALESCE(p_request.service_tier,'standard')<>'standard' OR COALESCE((q->>'priority_fee_aud')::numeric,0)>0 THEN
    RETURN 'express requests are not matched'; END IF;
  IF p_request.status NOT IN ('submitted','under_review','action_required') OR p_request.payment_approved_at IS NOT NULL
    OR p_request.funding_status<>'unpaid' OR COALESCE(p_request.funding_received,0)<>0 OR p_request.pricing_pending_acceptance
    OR EXISTS(SELECT 1 FROM public.exchange_request_payments WHERE request_id=p_request.id) THEN
    RETURN 'only requests waiting for approval can be matched'; END IF;
  IF p_role='anchor' THEN
    IF q->>'funding_currency'<>'IRT' OR q->>'recipient_currency'<>'AUD' THEN RETURN 'the customer must pay in Toman'; END IF;
    IF a->>'bsb' IS NULL OR a->>'account_number' IS NULL OR a->>'account_name' IS NULL THEN RETURN 'the recipient''s Australian account details are incomplete'; END IF;
  ELSE
    IF q->>'funding_currency'<>'AUD' OR q->>'recipient_currency'<>'IRT' THEN RETURN 'the customer must pay in AUD'; END IF;
    IF a->>'account_name' IS NULL OR COALESCE(a->>'iban',a->>'card_number',a->>'account_number') IS NULL THEN
      RETURN 'the recipient''s Iranian account details are incomplete'; END IF;
  END IF;
  IF NOT public.exchange_request_bank_details_valid(p_request.payment_details,q->>'funding_currency',true) THEN
    RETURN 'our payment details are missing on this request'; END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.direct_settlement_account(p_currency text) RETURNS uuid
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT id FROM public.bank_accounts WHERE direct_settlement AND currency=p_currency;
$$;

-- Create the match and approve the anchor request in one transaction.
-- p_payload: send_email, counterpart_ids (array, in order) and expected_legs (what
-- the admin saw), so a stale suggestion is refused instead of silently changed.
CREATE OR REPLACE FUNCTION public.approve_exchange_request_with_match(
  p_actor_id uuid,p_request_id uuid,p_expected_version integer,p_command_key uuid,p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  a public.exchange_requests%ROWTYPE; c public.exchange_requests%ROWTYPE; m public.exchange_request_matches%ROWTYPE;
  v_ids uuid[]; v_id uuid; v_position integer:=0; v_irt numeric; v_aud numeric; v_irt_leg numeric; v_aud_leg numeric;
  v_legs jsonb:='[]'::jsonb; v_reason text; v_match uuid; v_result jsonb; v_account jsonb;
BEGIN
  IF public.exchange_request_is_admin(p_actor_id) IS NOT TRUE THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
  IF p_request_id IS NULL OR p_expected_version IS NULL OR p_command_key IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_payload->'counterpart_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'counterpart_ids') NOT BETWEEN 1 AND 3
    OR jsonb_typeof(p_payload->'expected_legs') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Choose the requests to match'; END IF;
  SELECT * INTO m FROM public.exchange_request_matches WHERE command_key=p_command_key;
  IF FOUND THEN
    IF m.anchor_request_id<>p_request_id THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT: Command key reused'; END IF;
    v_result:=public.transition_exchange_request(p_actor_id,p_request_id,p_expected_version,p_command_key,'await_funds',
      jsonb_build_object('send_email',COALESCE(p_payload->'send_email','false'::jsonb)));
    RETURN v_result;
  END IF;
  SELECT array_agg(t.value::uuid ORDER BY t.ordinality) INTO v_ids
    FROM jsonb_array_elements_text(p_payload->'counterpart_ids') WITH ORDINALITY AS t(value,ordinality);
  IF (SELECT count(DISTINCT x) FROM unnest(v_ids) x)<>cardinality(v_ids) OR p_request_id=ANY(v_ids) THEN
    RAISE EXCEPTION 'Choose each request once'; END IF;
  -- Lock in a fixed order so two admins cannot build overlapping matches.
  PERFORM 1 FROM public.exchange_requests WHERE id=p_request_id OR id=ANY(v_ids) ORDER BY id FOR UPDATE;
  SELECT * INTO a FROM public.exchange_requests WHERE id=p_request_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request unavailable' USING ERRCODE='42501'; END IF;
  IF a.version<>p_expected_version THEN RAISE EXCEPTION 'REQUEST_CONFLICT: Reload request' USING ERRCODE='PT409'; END IF;
  v_reason:=public.exchange_request_match_ineligibility(a,'anchor');
  IF v_reason IS NOT NULL THEN RAISE EXCEPTION 'This request cannot be matched: %',v_reason; END IF;
  IF public.direct_settlement_account('AUD') IS NULL OR public.direct_settlement_account('IRT') IS NULL THEN
    RAISE EXCEPTION 'Direct settlement accounts are missing'; END IF;
  INSERT INTO public.exchange_request_matches(anchor_request_id,command_key,created_by)
    VALUES(a.id,p_command_key,p_actor_id) RETURNING id INTO v_match;
  INSERT INTO public.exchange_request_match_members(match_id,request_id,role,position) VALUES(v_match,a.id,'anchor',0);
  v_irt:=(a.quote->>'funding_total')::numeric; v_aud:=(a.quote->>'recipient_amount')::numeric;
  FOREACH v_id IN ARRAY v_ids LOOP
    v_position:=v_position+1;
    SELECT * INTO c FROM public.exchange_requests WHERE id=v_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'A matched request is unavailable'; END IF;
    v_reason:=public.exchange_request_match_ineligibility(c,'counterpart');
    IF v_reason IS NOT NULL THEN RAISE EXCEPTION '% cannot be matched: %',c.reference_code,v_reason; END IF;
    IF c.user_id=a.user_id THEN RAISE EXCEPTION '% belongs to the same customer',c.reference_code; END IF;
    v_irt_leg:=least(v_irt,(c.quote->>'recipient_amount')::numeric);
    v_aud_leg:=least(v_aud,(c.quote->>'funding_total')::numeric);
    IF v_irt_leg<=0 OR v_aud_leg<=0 THEN RAISE EXCEPTION '% adds nothing to this match',c.reference_code; END IF;
    v_irt:=v_irt-v_irt_leg; v_aud:=v_aud-v_aud_leg;
    INSERT INTO public.exchange_request_match_members(match_id,request_id,role,position) VALUES(v_match,c.id,'counterpart',v_position);
    v_account:=public.exchange_request_match_recipient_account(c);
    INSERT INTO public.exchange_request_match_legs(match_id,payer_request_id,payee_request_id,currency,amount,position,account_snapshot)
      VALUES(v_match,a.id,c.id,'IRT',v_irt_leg,v_position,v_account);
    v_legs:=v_legs||jsonb_build_object('payer',a.id,'payee',c.id,'currency','IRT','amount',v_irt_leg);
    INSERT INTO public.exchange_request_match_legs(match_id,payer_request_id,payee_request_id,currency,amount,position,account_snapshot)
      VALUES(v_match,c.id,a.id,'AUD',v_aud_leg,1,public.exchange_request_match_recipient_account(a));
    v_legs:=v_legs||jsonb_build_object('payer',c.id,'payee',a.id,'currency','AUD','amount',v_aud_leg);
    IF (c.quote->>'funding_total')::numeric>v_aud_leg THEN
      INSERT INTO public.exchange_request_match_legs(match_id,payer_request_id,payee_request_id,currency,amount,position,account_snapshot)
        VALUES(v_match,c.id,NULL,'AUD',(c.quote->>'funding_total')::numeric-v_aud_leg,2,c.payment_details);
      v_legs:=v_legs||jsonb_build_object('payer',c.id,'payee',NULL,'currency','AUD','amount',(c.quote->>'funding_total')::numeric-v_aud_leg);
    END IF;
  END LOOP;
  IF v_irt>0 THEN
    INSERT INTO public.exchange_request_match_legs(match_id,payer_request_id,payee_request_id,currency,amount,position,account_snapshot)
      VALUES(v_match,a.id,NULL,'IRT',v_irt,v_position+1,a.payment_details);
    v_legs:=v_legs||jsonb_build_object('payer',a.id,'payee',NULL,'currency','IRT','amount',v_irt);
  END IF;
  -- The admin must have seen exactly these transfers.
  IF jsonb_array_length(p_payload->'expected_legs')<>jsonb_array_length(v_legs) OR EXISTS(
    SELECT 1 FROM jsonb_array_elements(v_legs) l WHERE NOT EXISTS(
      SELECT 1 FROM jsonb_array_elements(p_payload->'expected_legs') e
      WHERE e->>'payer'=l->>'payer' AND e->>'payee' IS NOT DISTINCT FROM l->>'payee' AND e->>'currency'=l->>'currency'
        AND jsonb_typeof(e->'amount')='number' AND (e->>'amount')::numeric=(l->>'amount')::numeric)) THEN
    RAISE EXCEPTION 'MATCH_CHANGED: The matched requests changed. Refresh and choose again'; END IF;
  INSERT INTO public.audit_logs(actor_id,actor_email,action,target_type,target_id,new_value)
    VALUES(p_actor_id,(SELECT email FROM auth.users WHERE id=p_actor_id),'REQUEST_MATCH_CREATED','exchange_requests',a.id::text,
      jsonb_build_object('match_id',v_match,'counterparts',to_jsonb(v_ids),'legs',v_legs));
  v_result:=public.transition_exchange_request(p_actor_id,a.id,p_expected_version,p_command_key,'await_funds',
    jsonb_build_object('send_email',COALESCE(p_payload->'send_email','false'::jsonb)));
  RETURN v_result;
END;
$$;

-- Release a match before any money has moved. The anchor then pays our account
-- as an ordinary request; the other requests are approved as ordinary requests.
CREATE OR REPLACE FUNCTION public.release_exchange_request_match(p_actor_id uuid,p_match_id uuid,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE m public.exchange_request_matches%ROWTYPE;
BEGIN
  IF public.exchange_request_is_admin(p_actor_id) IS NOT TRUE THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
  IF length(btrim(COALESCE(p_reason,'')))<3 THEN RAISE EXCEPTION 'Enter a reason of at least 3 characters'; END IF;
  SELECT * INTO m FROM public.exchange_request_matches WHERE id=p_match_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Match unavailable'; END IF;
  IF m.status='released' THEN RETURN to_jsonb(m); END IF;
  IF m.status<>'active' OR EXISTS(SELECT 1 FROM public.exchange_request_match_members x JOIN public.exchange_requests r ON r.id=x.request_id
      WHERE x.match_id=m.id AND (x.funded_at IS NOT NULL OR r.funding_status<>'unpaid' OR (x.role='counterpart' AND r.payment_approved_at IS NOT NULL))) THEN
    RAISE EXCEPTION 'Money has already moved in this match. It can no longer be released'; END IF;
  UPDATE public.exchange_request_matches SET status='released',released_at=now(),released_by=p_actor_id,release_reason=btrim(p_reason)
    WHERE id=m.id RETURNING * INTO m;
  INSERT INTO public.audit_logs(actor_id,actor_email,action,target_type,target_id,new_value)
    VALUES(p_actor_id,(SELECT email FROM auth.users WHERE id=p_actor_id),'REQUEST_MATCH_RELEASED','exchange_requests',m.anchor_request_id::text,
      jsonb_build_object('match_id',m.id,'reason',m.release_reason));
  RETURN to_jsonb(m);
END;
$$;

-- Step 2 for a matched payer: verify every transfer of this request at once.
-- p_payload: send_email, date_jalali, accounting_rate, accounting_fee_aud and
-- own_account_id (the account that received the leg to our account, if any).
CREATE OR REPLACE FUNCTION public.finalize_matched_request_funds(
  p_actor_id uuid,p_request_id uuid,p_expected_version integer,p_command_key uuid,p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.exchange_requests%ROWTYPE; x public.exchange_request_match_members%ROWTYPE; m public.exchange_request_matches%ROWTYPE;
  l public.exchange_request_match_legs%ROWTYPE; v_own public.bank_accounts%ROWTYPE; v_clearing uuid; v_result jsonb; v_ledger uuid;
  v_payload jsonb;
BEGIN
  IF public.exchange_request_is_admin(p_actor_id) IS NOT TRUE THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR COALESCE(p_payload->>'date_jalali','') !~ '^[0-9]{4}/[0-9]{2}/[0-9]{2}$' THEN
    RAISE EXCEPTION 'Missing accounting date'; END IF;
  SELECT * INTO r FROM public.exchange_requests WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request unavailable' USING ERRCODE='42501'; END IF;
  SELECT x2.* INTO x FROM public.exchange_request_match_members x2 WHERE x2.request_id=r.id;
  SELECT * INTO m FROM public.exchange_request_matches WHERE id=x.match_id FOR UPDATE;
  IF NOT FOUND OR m.status<>'active' THEN RAISE EXCEPTION 'This request is not in an active direct settlement'; END IF;
  IF x.role='counterpart' AND NOT EXISTS(SELECT 1 FROM public.exchange_request_match_members WHERE match_id=m.id AND role='anchor' AND funded_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Verify the Toman payment of the matched request first'; END IF;
  v_clearing:=public.direct_settlement_account(r.quote->>'funding_currency');
  IF EXISTS(SELECT 1 FROM public.exchange_request_match_legs WHERE payer_request_id=r.id AND match_id=m.id AND payee_request_id IS NULL) THEN
    SELECT * INTO v_own FROM public.bank_accounts WHERE id=NULLIF(p_payload->>'own_account_id','')::uuid FOR SHARE;
    IF NOT FOUND OR v_own.currency IS DISTINCT FROM r.quote->>'funding_currency' OR v_own.direct_settlement THEN
      RAISE EXCEPTION 'Choose the account that received the transfer to our account'; END IF;
  END IF;
  v_payload:=(p_payload-'own_account_id')||jsonb_build_object('final_funding_total',(r.quote->>'funding_total')::numeric,
    'final_recipient_amount',(r.quote->>'recipient_amount')::numeric,'receiver_account_id',v_clearing);
  IF NOT v_payload ? 'send_email' THEN v_payload:=v_payload||'{"send_email":false}'; END IF;
  v_result:=public.finalize_exchange_request_funds(p_actor_id,r.id,p_expected_version,p_command_key,v_payload);
  -- A retry returns the recorded result above; record each transfer only once.
  FOR l IN SELECT * FROM public.exchange_request_match_legs WHERE payer_request_id=r.id AND match_id=m.id AND verified_at IS NULL ORDER BY position LOOP
    v_ledger:=NULL;
    IF l.payee_request_id IS NULL THEN
      INSERT INTO public.ledger(transaction_id,date_gregorian,date_jalali,type,entry_type,exchange_rate,amount_aud,amount_toman,
        sender,recipient,fee_aud,payer_account_id,receiver_account_id,notes,created_by)
      VALUES(NULL,current_date,p_payload->>'date_jalali','buy_aud','transfer',(r.quote->>'applied_rate')::numeric,
        CASE WHEN l.currency='AUD' THEN l.amount ELSE 0 END,CASE WHEN l.currency='IRT' THEN l.amount ELSE 0 END,
        r.quote->'sender_snapshot'->>'name',v_own.account_name,0,v_clearing,v_own.id,
        'Direct settlement '||r.reference_code||': part paid to our account',p_actor_id) RETURNING id INTO v_ledger;
    END IF;
    UPDATE public.exchange_request_match_legs SET verified_at=now(),verified_by=p_actor_id,
      received_account_id=CASE WHEN l.payee_request_id IS NULL THEN v_own.id ELSE v_clearing END,ledger_id=v_ledger WHERE id=l.id;
  END LOOP;
  UPDATE public.exchange_request_match_members SET funded_at=COALESCE(funded_at,now()) WHERE match_id=m.id AND request_id=r.id;
  RETURN v_result;
END;
$$;

-- Step 3 for a matched request: the recipient was paid by the other customers.
-- p_payload: send_email, date_jalali, settlement_reference and, when the other
-- customers covered only part of the payout, shortfall_account_id (the account we
-- paid the rest from).
CREATE OR REPLACE FUNCTION public.complete_matched_request(
  p_actor_id uuid,p_request_id uuid,p_expected_version integer,p_command_key uuid,p_action text,p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.exchange_requests%ROWTYPE; x public.exchange_request_match_members%ROWTYPE; m public.exchange_request_matches%ROWTYPE;
  v_direct numeric; v_shortfall numeric; v_own public.bank_accounts%ROWTYPE; v_payout uuid; v_collection uuid; v_result jsonb; v_ledger uuid;
BEGIN
  IF public.exchange_request_is_admin(p_actor_id) IS NOT TRUE THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
  IF p_action NOT IN ('complete','reconcile_complete') OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR COALESCE(p_payload->>'date_jalali','') !~ '^[0-9]{4}/[0-9]{2}/[0-9]{2}$' THEN RAISE EXCEPTION 'Invalid completion'; END IF;
  SELECT * INTO r FROM public.exchange_requests WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request unavailable' USING ERRCODE='42501'; END IF;
  SELECT x2.* INTO x FROM public.exchange_request_match_members x2 WHERE x2.request_id=r.id;
  SELECT * INTO m FROM public.exchange_request_matches WHERE id=x.match_id FOR UPDATE;
  IF NOT FOUND OR m.status<>'active' THEN RAISE EXCEPTION 'This request is not in an active direct settlement'; END IF;
  IF x.funded_at IS NULL THEN RAISE EXCEPTION 'Verify this customer''s payment first'; END IF;
  IF EXISTS(SELECT 1 FROM public.exchange_request_match_legs WHERE match_id=m.id AND payee_request_id=r.id AND verified_at IS NULL) THEN
    RAISE EXCEPTION 'The other customer''s payment to this recipient is not verified yet'; END IF;
  SELECT COALESCE(sum(amount),0) INTO v_direct FROM public.exchange_request_match_legs WHERE match_id=m.id AND payee_request_id=r.id;
  v_shortfall:=(r.quote->>'recipient_amount')::numeric-v_direct;
  v_payout:=public.direct_settlement_account(r.quote->>'recipient_currency');
  v_collection:=public.direct_settlement_account(r.quote->>'funding_currency');
  IF v_shortfall<0 THEN RAISE EXCEPTION 'The direct payments exceed the recipient amount'; END IF;
  IF v_shortfall>0 AND x.shortfall_ledger_id IS NULL THEN
    SELECT * INTO v_own FROM public.bank_accounts WHERE id=NULLIF(p_payload->>'shortfall_account_id','')::uuid FOR SHARE;
    IF NOT FOUND OR v_own.currency IS DISTINCT FROM r.quote->>'recipient_currency' OR v_own.direct_settlement THEN
      RAISE EXCEPTION 'Choose the account we paid the rest from'; END IF;
  END IF;
  v_result:=public.transition_exchange_request(p_actor_id,r.id,p_expected_version,p_command_key,p_action,
    (p_payload-'shortfall_account_id')||jsonb_build_object('payer_account_id',v_payout,'receiver_account_id',v_collection,'transfer_method','free'));
  IF v_shortfall>0 AND x.shortfall_ledger_id IS NULL THEN
    INSERT INTO public.ledger(transaction_id,date_gregorian,date_jalali,type,entry_type,exchange_rate,amount_aud,amount_toman,
      sender,recipient,fee_aud,payer_account_id,receiver_account_id,notes,created_by)
    VALUES(NULL,current_date,p_payload->>'date_jalali','buy_aud','transfer',(r.quote->>'applied_rate')::numeric,
      CASE WHEN r.quote->>'recipient_currency'='AUD' THEN v_shortfall ELSE 0 END,CASE WHEN r.quote->>'recipient_currency'='IRT' THEN v_shortfall ELSE 0 END,
      v_own.account_name,COALESCE(r.quote->'recipient_snapshot'->>'full_name',r.quote->'recipient_snapshot'->>'account_name'),0,v_own.id,v_payout,
      'Direct settlement '||r.reference_code||': rest paid from our account',p_actor_id) RETURNING id INTO v_ledger;
    UPDATE public.exchange_request_match_members SET shortfall_ledger_id=v_ledger WHERE match_id=m.id AND request_id=r.id;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.exchange_request_match_members x2 JOIN public.exchange_requests r2 ON r2.id=x2.request_id
      WHERE x2.match_id=m.id AND r2.status<>'completed') THEN
    UPDATE public.exchange_request_matches SET status='settled',settled_at=now() WHERE id=m.id;
  END IF;
  RETURN v_result;
END;
$$;

-- Database guards, independent of the admin screens.
CREATE OR REPLACE FUNCTION public.guard_exchange_request_match() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE x public.exchange_request_match_members%ROWTYPE;
BEGIN
  SELECT x2.* INTO x FROM public.exchange_request_match_members x2 JOIN public.exchange_request_matches m ON m.id=x2.match_id
    WHERE x2.request_id=NEW.id AND m.status='active';
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF x.role='counterpart' AND OLD.payment_approved_at IS NULL AND NEW.payment_approved_at IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM public.exchange_request_match_members WHERE match_id=x.match_id AND role='anchor' AND funded_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Approve this request after the matched Toman payment is verified'; END IF;
  -- Customers cannot cancel while another customer may be paying their recipient.
  IF NEW.status='cancelled' AND OLD.status<>'cancelled' AND (x.role='counterpart' OR OLD.evidence_submitted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'This request can no longer be cancelled online. Please send us a message'; END IF;
  IF NEW.status='rejected' AND OLD.status<>'rejected' THEN
    RAISE EXCEPTION 'Release the direct settlement before rejecting this request'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_exchange_request_match ON public.exchange_requests;
CREATE TRIGGER guard_exchange_request_match BEFORE UPDATE OF payment_approved_at,status ON public.exchange_requests
FOR EACH ROW EXECUTE FUNCTION public.guard_exchange_request_match();

-- An anchor that closes before paying anything releases its match automatically
-- (missed deadline or customer cancellation), so the other requests continue as usual.
CREATE OR REPLACE FUNCTION public.release_exchange_request_match_on_close() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.status IN ('cancelled','expired') AND OLD.status IS DISTINCT FROM NEW.status AND NEW.funding_status='unpaid'
    AND NEW.evidence_submitted_at IS NULL THEN
    UPDATE public.exchange_request_matches m SET status='released',released_at=now(),
      release_reason=CASE NEW.status WHEN 'expired' THEN 'Payment deadline passed' ELSE 'Customer cancelled' END
    WHERE m.anchor_request_id=NEW.id AND m.status='active'
      AND NOT EXISTS(SELECT 1 FROM public.exchange_request_match_members x WHERE x.match_id=m.id AND x.funded_at IS NOT NULL);
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS release_exchange_request_match_on_close ON public.exchange_requests;
CREATE TRIGGER release_exchange_request_match_on_close AFTER UPDATE OF status ON public.exchange_requests
FOR EACH ROW EXECUTE FUNCTION public.release_exchange_request_match_on_close();

-- A receipt sent under one account of the payment card. The ordinary command
-- checks the owner, approval and limits; this only records which transfer it is for.
CREATE OR REPLACE FUNCTION public.attach_matched_request_receipt(p_actor_id uuid,p_request_id uuid,p_receipt_id uuid,p_path text,p_original_name text,
  p_content_type text,p_size_bytes integer,p_sha256 text,p_command_key uuid,p_leg_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_result jsonb;
BEGIN
  v_result:=public.attach_exchange_request_receipt(p_actor_id,p_request_id,p_receipt_id,p_path,p_original_name,p_content_type,p_size_bytes,p_sha256,p_command_key);
  IF NOT EXISTS(SELECT 1 FROM public.exchange_request_match_legs l JOIN public.exchange_request_matches m ON m.id=l.match_id
    WHERE l.id=p_leg_id AND l.payer_request_id=p_request_id AND m.status='active') THEN
    RAISE EXCEPTION 'This account is no longer part of the payment. Refresh the page.' USING ERRCODE='22023'; END IF;
  INSERT INTO public.exchange_request_match_leg_receipts(leg_id,receipt_id) VALUES(p_leg_id,(v_result->>'id')::uuid) ON CONFLICT DO NOTHING;
  RETURN v_result;
END;
$$;

-- Emails show the same transfers as the dashboard.
CREATE OR REPLACE FUNCTION public.snapshot_request_delivery_bank_details() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.exchange_requests%ROWTYPE; v_legs jsonb;
BEGIN
  SELECT * INTO STRICT r FROM public.exchange_requests WHERE id=NEW.request_id;
  NEW.payload_snapshot:=NEW.payload_snapshot||jsonb_build_object('iran_banking_notice_fa',
    COALESCE(NULLIF(r.quote->'policy_snapshot'->>'iran_banking_notice_fa',''),
      'واریز در ایران تابع چرخه‌های ساتنا و پایا و ساعات کاری بانک است.'));
  IF r.payment_approved_at IS NULL THEN
    NEW.payload_snapshot:=NEW.payload_snapshot-ARRAY['payment_details','payment_instructions','payment_instructions_fa','payment_legs'];
  ELSIF NEW.event_type IN ('submitted','await_funds') THEN
    SELECT jsonb_agg(jsonb_build_object('currency',l.currency,'amount',l.amount,'account',l.account_snapshot,'direct',l.payee_request_id IS NOT NULL) ORDER BY l.position)
      INTO v_legs FROM public.exchange_request_match_legs l JOIN public.exchange_request_matches m ON m.id=l.match_id
      WHERE l.payer_request_id=r.id AND m.status IN ('active','settled');
    NEW.payload_snapshot:=NEW.payload_snapshot||jsonb_strip_nulls(jsonb_build_object(
      'payment_details',r.payment_details,'payment_instructions',r.payment_instructions,
      'payment_instructions_fa',r.payment_instructions_fa,'payment_approved_at',r.payment_approved_at,'payment_legs',v_legs));
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.snapshot_request_delivery_bank_details() FROM PUBLIC,anon,authenticated,service_role;

REVOKE ALL ON FUNCTION public.exchange_request_match_recipient_account(public.exchange_requests) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.exchange_request_match_ineligibility(public.exchange_requests,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.direct_settlement_account(text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.approve_exchange_request_with_match(uuid,uuid,integer,uuid,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.release_exchange_request_match(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.finalize_matched_request_funds(uuid,uuid,integer,uuid,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.complete_matched_request(uuid,uuid,integer,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.guard_exchange_request_match() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.release_exchange_request_match_on_close() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.attach_matched_request_receipt(uuid,uuid,uuid,text,text,text,integer,text,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.attach_matched_request_receipt(uuid,uuid,uuid,text,text,text,integer,text,uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.approve_exchange_request_with_match(uuid,uuid,integer,uuid,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_exchange_request_match(uuid,uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_matched_request_funds(uuid,uuid,integer,uuid,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_matched_request(uuid,uuid,integer,uuid,text,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
