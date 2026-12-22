-- Direct settlement, part two (Pezhman, 22 Dec 2026). Run after migration 75; do not
-- run migration 75 again afterwards.
--
-- 1. A Toman payer can also pay the recipients of customers whose AUD is already in
--    our account ("prefunded"). Those customers make no further transfer. The Toman
--    goes straight to their recipients instead of through our Iranian account, and we
--    pay the Toman payer's Australian recipient from our AUD account.
-- 2. A customer is shown at most three accounts. When their money is more than the
--    matched recipients need, the last of those accounts is ours.
-- 3. A matched request can only be completed through the direct settlement, so its
--    recipient can never be paid twice.
-- Installation does not change existing requests, payments or ledger rows.
BEGIN;

ALTER TABLE public.exchange_request_match_members ADD COLUMN IF NOT EXISTS prefunded boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.exchange_request_match_ineligibility(p_request public.exchange_requests,p_role text) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE q jsonb:=p_request.quote; a jsonb:=public.exchange_request_match_recipient_account(p_request);
  v_prefunded boolean:=p_role='counterpart' AND p_request.status='ready' AND p_request.funding_status='confirmed';
BEGIN
  IF EXISTS(SELECT 1 FROM public.exchange_request_match_members WHERE request_id=p_request.id) THEN
    RETURN 'already used in a direct settlement'; END IF;
  IF NULLIF(btrim(COALESCE(q->>'institution_name','')),'') IS NOT NULL OR NULLIF(btrim(COALESCE(q->>'payment_link','')),'') IS NOT NULL THEN
    RETURN 'international payments are settled through our account only'; END IF;
  IF COALESCE(p_request.service_tier,'standard')<>'standard' OR COALESCE((q->>'priority_fee_aud')::numeric,0)>0 THEN
    RETURN 'express requests are not matched'; END IF;
  IF v_prefunded THEN
    IF EXISTS(SELECT 1 FROM public.exchange_request_executions WHERE request_id=p_request.id)
      OR EXISTS(SELECT 1 FROM public.exchange_request_refunds WHERE request_id=p_request.id) THEN
      RETURN 'its payout or a refund has already started'; END IF;
    IF (SELECT count(DISTINCT account_id) FROM public.exchange_request_effective_payments WHERE request_id=p_request.id)<>1 THEN
      RETURN 'its payment was received in more than one account'; END IF;
  ELSIF p_request.status NOT IN ('submitted','under_review','action_required') OR p_request.payment_approved_at IS NOT NULL
    OR p_request.funding_status<>'unpaid' OR COALESCE(p_request.funding_received,0)<>0 OR p_request.pricing_pending_acceptance
    OR EXISTS(SELECT 1 FROM public.exchange_request_payments WHERE request_id=p_request.id) THEN
    RETURN 'only requests waiting for approval, or whose AUD we already received, can be matched'; END IF;
  IF p_role='anchor' THEN
    IF q->>'funding_currency'<>'IRT' OR q->>'recipient_currency'<>'AUD' THEN RETURN 'the customer must pay in Toman'; END IF;
    IF a->>'bsb' IS NULL OR a->>'account_number' IS NULL OR a->>'account_name' IS NULL THEN RETURN 'the recipient''s Australian account details are incomplete'; END IF;
  ELSE
    IF q->>'funding_currency'<>'AUD' OR q->>'recipient_currency'<>'IRT' THEN RETURN 'the customer must pay in AUD'; END IF;
    IF a->>'account_name' IS NULL OR COALESCE(a->>'iban',a->>'card_number',a->>'account_number') IS NULL THEN
      RETURN 'the recipient''s Iranian account details are incomplete'; END IF;
  END IF;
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
  v_ids uuid[]; v_id uuid; v_position integer:=0; v_irt numeric; v_aud numeric; v_irt_leg numeric; v_aud_leg numeric;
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
    v_prefunded:=c.status='ready';
    v_irt_leg:=least(v_irt,(c.quote->>'recipient_amount')::numeric);
    v_aud_leg:=CASE WHEN v_prefunded THEN 0 ELSE least(v_aud,(c.quote->>'funding_total')::numeric) END;
    IF v_irt_leg<=0 OR (v_aud_leg<=0 AND NOT v_prefunded) THEN RAISE EXCEPTION '% adds nothing to this match',c.reference_code; END IF;
    v_irt:=v_irt-v_irt_leg; v_aud:=v_aud-v_aud_leg;
    INSERT INTO public.exchange_request_match_members(match_id,request_id,role,position,prefunded) VALUES(v_match,c.id,'counterpart',v_position,v_prefunded);
    v_account:=public.exchange_request_match_recipient_account(c);
    INSERT INTO public.exchange_request_match_legs(match_id,payer_request_id,payee_request_id,currency,amount,position,account_snapshot)
      VALUES(v_match,a.id,c.id,'IRT',v_irt_leg,v_position,v_account);
    v_legs:=v_legs||jsonb_build_object('payer',a.id,'payee',c.id,'currency','IRT','amount',v_irt_leg);
    -- This customer's AUD is already in our account: they pay nothing more, and
    -- we pay the Toman payer's recipient from our own AUD account.
    CONTINUE WHEN v_prefunded;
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
      WHERE x.match_id=m.id AND (x.funded_at IS NOT NULL OR (NOT x.prefunded AND (r.funding_status<>'unpaid' OR (x.role='counterpart' AND r.payment_approved_at IS NOT NULL))))) THEN
    RAISE EXCEPTION 'Money has already moved in this match. It can no longer be released'; END IF;
  UPDATE public.exchange_request_matches SET status='released',released_at=now(),released_by=p_actor_id,release_reason=btrim(p_reason)
    WHERE id=m.id RETURNING * INTO m;
  INSERT INTO public.audit_logs(actor_id,actor_email,action,target_type,target_id,new_value)
    VALUES(p_actor_id,(SELECT email FROM auth.users WHERE id=p_actor_id),'REQUEST_MATCH_RELEASED','exchange_requests',m.anchor_request_id::text,
      jsonb_build_object('match_id',m.id,'reason',m.release_reason));
  RETURN to_jsonb(m);
END;
$$;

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
  IF x.prefunded THEN RAISE EXCEPTION 'This customer''s payment is already confirmed'; END IF;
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
  IF x.funded_at IS NULL AND NOT x.prefunded THEN RAISE EXCEPTION 'Verify this customer''s payment first'; END IF;
  IF EXISTS(SELECT 1 FROM public.exchange_request_match_legs WHERE match_id=m.id AND payee_request_id=r.id AND verified_at IS NULL) THEN
    RAISE EXCEPTION 'The other customer''s payment to this recipient is not verified yet'; END IF;
  SELECT COALESCE(sum(amount),0) INTO v_direct FROM public.exchange_request_match_legs WHERE match_id=m.id AND payee_request_id=r.id;
  v_shortfall:=(r.quote->>'recipient_amount')::numeric-v_direct;
  v_payout:=public.direct_settlement_account(r.quote->>'recipient_currency');
  -- Money we received before the match stays in the account that really received it.
  IF x.prefunded THEN
    SELECT CASE WHEN count(DISTINCT account_id)=1 THEN min(account_id::text)::uuid END INTO v_collection
      FROM public.exchange_request_effective_payments WHERE request_id=r.id;
    IF v_collection IS NULL THEN RAISE EXCEPTION 'This customer''s payment was received in more than one account'; END IF;
  ELSE v_collection:=public.direct_settlement_account(r.quote->>'funding_currency'); END IF;
  IF v_shortfall<0 THEN RAISE EXCEPTION 'The direct payments exceed the recipient amount'; END IF;
  IF v_shortfall>0 AND x.shortfall_ledger_id IS NULL THEN
    SELECT * INTO v_own FROM public.bank_accounts WHERE id=NULLIF(p_payload->>'shortfall_account_id','')::uuid FOR SHARE;
    IF NOT FOUND OR v_own.currency IS DISTINCT FROM r.quote->>'recipient_currency' OR v_own.direct_settlement THEN
      RAISE EXCEPTION 'Choose the account we paid the rest from'; END IF;
  END IF;
  PERFORM set_config('app.direct_settlement_completion',r.id::text,true);
  v_result:=public.transition_exchange_request(p_actor_id,r.id,p_expected_version,p_command_key,p_action,
    (p_payload-'shortfall_account_id')||jsonb_build_object('payer_account_id',v_payout,'receiver_account_id',v_collection,'transfer_method','free'));
  PERFORM set_config('app.direct_settlement_completion','',true);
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
  -- The other customer pays this recipient: completing it as an ordinary payout would pay twice.
  IF NEW.status='completed' AND OLD.status<>'completed'
    AND COALESCE(current_setting('app.direct_settlement_completion',true),'')<>NEW.id::text THEN
    RAISE EXCEPTION 'This request is in a direct settlement. Complete it with the direct settlement form'; END IF;
  IF x.prefunded AND NEW.funding_status='refund_pending' AND OLD.funding_status<>'refund_pending' THEN
    RAISE EXCEPTION 'Release the direct settlement before returning this customer''s money'; END IF;
  -- Customers cannot cancel while another customer may be paying their recipient.
  IF NEW.status='cancelled' AND OLD.status<>'cancelled' AND (x.role='counterpart' OR OLD.evidence_submitted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'This request can no longer be cancelled online. Please send us a message'; END IF;
  IF NEW.status='rejected' AND OLD.status<>'rejected' THEN
    RAISE EXCEPTION 'Release the direct settlement before rejecting this request'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_exchange_request_match ON public.exchange_requests;
CREATE TRIGGER guard_exchange_request_match BEFORE UPDATE OF payment_approved_at,status,funding_status ON public.exchange_requests
FOR EACH ROW EXECUTE FUNCTION public.guard_exchange_request_match();

NOTIFY pgrst,'reload schema';
COMMIT;
