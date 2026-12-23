-- Direct settlement, part four (Pezhman, 23 Dec 2026). Run after migration 77;
-- do not run 75, 76 or 77 again afterwards.
--
-- An international payment is still paid out by us only. But the customer in Iran who
-- asked for it may now pay their Toman to the recipients of AUD payers whose money has
-- already arrived, instead of paying all of it to our Iranian account.
-- Installation does not change existing requests, matches, payments or ledger rows.
BEGIN;

CREATE OR REPLACE FUNCTION public.exchange_request_is_international(p_request public.exchange_requests) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
  SELECT NULLIF(btrim(COALESCE(p_request.quote->>'institution_name','')),'') IS NOT NULL
    OR NULLIF(btrim(COALESCE(p_request.quote->>'payment_link','')),'') IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.exchange_request_match_ineligibility(p_request public.exchange_requests,p_role text) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE q jsonb:=p_request.quote; a jsonb:=public.exchange_request_match_recipient_account(p_request);
  v_prefunded boolean:=p_role='counterpart' AND p_request.status='ready' AND p_request.funding_status='confirmed';
  v_international boolean:=public.exchange_request_is_international(p_request);
BEGIN
  -- Once the customer's own money has arrived, an earlier match used only their paying side.
  IF EXISTS(SELECT 1 FROM public.exchange_request_match_members x JOIN public.exchange_request_matches m ON m.id=x.match_id
      WHERE x.request_id=p_request.id AND (NOT v_prefunded OR x.prefunded OR x.funded_at IS NULL OR m.status='released')) THEN
    RETURN 'already used in a direct settlement'; END IF;
  IF v_international AND (p_role<>'anchor' OR q->>'funding_currency' IS DISTINCT FROM 'IRT') THEN
    RETURN 'international payments are paid out by us only'; END IF;
  IF COALESCE(p_request.service_tier,'standard')<>'standard' OR COALESCE((q->>'priority_fee_aud')::numeric,0)>0 THEN
    RETURN 'express requests are not matched'; END IF;
  IF v_prefunded THEN
    IF EXISTS(SELECT 1 FROM public.exchange_request_executions WHERE request_id=p_request.id)
      OR EXISTS(SELECT 1 FROM public.exchange_request_refunds WHERE request_id=p_request.id) THEN
      RETURN 'its payout or a refund has already started'; END IF;
    IF (SELECT count(DISTINCT account_id) FROM public.exchange_request_effective_payments WHERE request_id=p_request.id)<>1 THEN
      RETURN 'its payment was received in more than one account'; END IF;
    IF (q->>'recipient_amount')::numeric<=public.exchange_request_direct_total(p_request.id) THEN
      RETURN 'its recipient is already paid directly'; END IF;
  ELSIF p_request.status NOT IN ('submitted','under_review','action_required') OR p_request.payment_approved_at IS NOT NULL
    OR p_request.funding_status<>'unpaid' OR COALESCE(p_request.funding_received,0)<>0 OR p_request.pricing_pending_acceptance
    OR EXISTS(SELECT 1 FROM public.exchange_request_payments WHERE request_id=p_request.id) THEN
    RETURN 'only requests waiting for approval, or whose money already arrived, can be matched'; END IF;
  IF q->>'funding_currency'='IRT' AND q->>'recipient_currency'='AUD' THEN
    IF p_role='counterpart' AND NOT v_prefunded THEN RETURN 'the customer must pay in AUD'; END IF;
    IF NOT v_international AND (a->>'bsb' IS NULL OR a->>'account_number' IS NULL OR a->>'account_name' IS NULL) THEN RETURN 'the recipient''s Australian account details are incomplete'; END IF;
  ELSIF q->>'funding_currency'='AUD' AND q->>'recipient_currency'='IRT' THEN
    -- When an AUD payer pays first, nobody is shown their Iranian recipient.
    IF p_role='counterpart' AND (a->>'account_name' IS NULL OR COALESCE(a->>'iban',a->>'card_number',a->>'account_number') IS NULL) THEN
      RETURN 'the recipient''s Iranian account details are incomplete'; END IF;
  ELSE RETURN 'the currencies do not fit'; END IF;
  -- A customer who already paid us makes no further transfer.
  IF NOT v_prefunded AND NOT public.exchange_request_bank_details_valid(p_request.payment_details,q->>'funding_currency',true) THEN
    RETURN 'our payment details are missing on this request'; END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_exchange_request_with_match(
  p_actor_id uuid,p_request_id uuid,p_expected_version integer,p_command_key uuid,p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  a public.exchange_requests%ROWTYPE; c public.exchange_requests%ROWTYPE; m public.exchange_request_matches%ROWTYPE;
  v_ids uuid[]; v_id uuid; v_position integer:=0; v_pays numeric; v_needs numeric; v_direct numeric; v_back numeric;
  v_in text; v_out text;
  v_legs jsonb:='[]'::jsonb; v_reason text; v_match uuid; v_result jsonb; v_account jsonb; v_prefunded boolean;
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
  v_in:=a.quote->>'funding_currency'; v_out:=a.quote->>'recipient_currency';
  INSERT INTO public.exchange_request_matches(anchor_request_id,command_key,created_by,payer_currency)
    VALUES(a.id,p_command_key,p_actor_id,v_in) RETURNING id INTO v_match;
  INSERT INTO public.exchange_request_match_members(match_id,request_id,role,position) VALUES(v_match,a.id,'anchor',0);
  v_pays:=(a.quote->>'funding_total')::numeric; v_needs:=(a.quote->>'recipient_amount')::numeric;
  FOREACH v_id IN ARRAY v_ids LOOP
    v_position:=v_position+1;
    SELECT * INTO c FROM public.exchange_requests WHERE id=v_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'A matched request is unavailable'; END IF;
    v_reason:=public.exchange_request_match_ineligibility(c,'counterpart');
    IF v_reason IS NOT NULL THEN RAISE EXCEPTION '% cannot be matched: %',c.reference_code,v_reason; END IF;
    IF c.quote->>'funding_currency' IS NOT DISTINCT FROM v_in THEN RAISE EXCEPTION '% goes in the same direction',c.reference_code; END IF;
    IF c.user_id=a.user_id THEN RAISE EXCEPTION '% belongs to the same customer',c.reference_code; END IF;
    v_prefunded:=c.status='ready';
    -- Nobody else can pay an institution, so an unpaid AUD payer has nothing to pay here.
    IF NOT v_prefunded AND public.exchange_request_is_international(a) THEN
      RAISE EXCEPTION '% cannot be matched: its payment must arrive before it can be matched with an international payment',c.reference_code; END IF;
    v_direct:=least(v_pays,(c.quote->>'recipient_amount')::numeric-public.exchange_request_direct_total(c.id));
    v_back:=CASE WHEN v_prefunded THEN 0 ELSE least(v_needs,(c.quote->>'funding_total')::numeric) END;
    IF v_direct<=0 OR (v_back<=0 AND NOT v_prefunded) THEN RAISE EXCEPTION '% adds nothing to this match',c.reference_code; END IF;
    v_pays:=v_pays-v_direct; v_needs:=v_needs-v_back;
    INSERT INTO public.exchange_request_match_members(match_id,request_id,role,position,prefunded) VALUES(v_match,c.id,'counterpart',v_position,v_prefunded);
    v_account:=public.exchange_request_match_recipient_account(c);
    INSERT INTO public.exchange_request_match_legs(match_id,payer_request_id,payee_request_id,currency,amount,position,account_snapshot)
      VALUES(v_match,a.id,c.id,v_in,v_direct,v_position,v_account);
    v_legs:=v_legs||jsonb_build_object('payer',a.id,'payee',c.id,'currency',v_in,'amount',v_direct);
    -- This customer's money has already arrived: they pay nothing more, and we pay
    -- the recipient of the customer who pays now from our own account.
    CONTINUE WHEN v_prefunded;
    INSERT INTO public.exchange_request_match_legs(match_id,payer_request_id,payee_request_id,currency,amount,position,account_snapshot)
      VALUES(v_match,c.id,a.id,v_out,v_back,1,public.exchange_request_match_recipient_account(a));
    v_legs:=v_legs||jsonb_build_object('payer',c.id,'payee',a.id,'currency',v_out,'amount',v_back);
    IF (c.quote->>'funding_total')::numeric>v_back THEN
      INSERT INTO public.exchange_request_match_legs(match_id,payer_request_id,payee_request_id,currency,amount,position,account_snapshot)
        VALUES(v_match,c.id,NULL,v_out,(c.quote->>'funding_total')::numeric-v_back,2,c.payment_details);
      v_legs:=v_legs||jsonb_build_object('payer',c.id,'payee',NULL,'currency',v_out,'amount',(c.quote->>'funding_total')::numeric-v_back);
    END IF;
  END LOOP;
  IF v_pays>0 THEN
    INSERT INTO public.exchange_request_match_legs(match_id,payer_request_id,payee_request_id,currency,amount,position,account_snapshot)
      VALUES(v_match,a.id,NULL,v_in,v_pays,v_position+1,a.payment_details);
    v_legs:=v_legs||jsonb_build_object('payer',a.id,'payee',NULL,'currency',v_in,'amount',v_pays);
  END IF;
  -- A customer sees at most three accounts; ours, when needed, is always the last one.
  IF (SELECT count(*) FROM public.exchange_request_match_legs WHERE match_id=v_match AND payer_request_id=a.id)>3 THEN
    RAISE EXCEPTION 'A customer can be shown at most three accounts. Choose fewer requests'; END IF;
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

REVOKE ALL ON FUNCTION public.exchange_request_is_international(public.exchange_requests) FROM PUBLIC,anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
