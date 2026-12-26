-- Direct settlement, part six (Pezhman, 26 Dec 2026). Run after migration 80; do not run
-- 75 to 80 again. It can be run before or after 82 and 83: verifying a payment already looks
-- in the active settlement only, as migration 83 does.
--
-- The admin can now edit the amounts of a direct settlement:
-- 1. Choosing a match takes a lower amount for each account a customer is asked to pay.
--    Without one, each account still gets as much as possible.
-- 2. Verifying a customer's payment takes what really arrived in each account, and the
--    final amount of that customer's own recipient. A transfer the customer did not make
--    is entered as 0 and leaves the settlement.
-- 3. Completing a request takes a different final amount for the recipient, so the rest we
--    pay from our own account can be corrected.
-- Everything else follows from these amounts, so both transit accounts still end at 0:
-- * a recipient who got less from another customer gets the rest from us;
-- * a recipient who got more keeps it, and that request records the higher amount;
-- * when this customer's recipient should get less than a customer who has not been
--   approved yet was going to pay, that customer pays the difference to our account.
-- Installation does not change existing requests, matches, payments or ledger rows.
BEGIN;

-- The agreed amount, kept from the first time an admin records a different one.
ALTER TABLE public.exchange_request_match_legs ADD COLUMN IF NOT EXISTS agreed_amount numeric CHECK(agreed_amount>0);

CREATE OR REPLACE FUNCTION public.approve_exchange_request_with_match(
  p_actor_id uuid,p_request_id uuid,p_expected_version integer,p_command_key uuid,p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  a public.exchange_requests%ROWTYPE; c public.exchange_requests%ROWTYPE; m public.exchange_request_matches%ROWTYPE;
  v_ids uuid[]; v_id uuid; v_position integer:=0; v_pays numeric; v_needs numeric; v_direct numeric; v_back numeric;
  v_in text; v_out text;
  v_legs jsonb:='[]'::jsonb; v_reason text; v_match uuid; v_result jsonb; v_account jsonb; v_prefunded boolean;
  v_limits jsonb:=COALESCE(p_payload->'amounts','[]'::jsonb);
BEGIN
  IF public.exchange_request_is_admin(p_actor_id) IS NOT TRUE THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
  IF p_request_id IS NULL OR p_expected_version IS NULL OR p_command_key IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_payload->'counterpart_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'counterpart_ids') NOT BETWEEN 1 AND 3
    OR jsonb_typeof(p_payload->'expected_legs') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Choose the requests to match'; END IF;
  IF jsonb_typeof(v_limits) IS DISTINCT FROM 'array' OR EXISTS(SELECT 1 FROM jsonb_array_elements(v_limits) e
      WHERE jsonb_typeof(e->'amount') IS DISTINCT FROM 'number' OR (e->>'amount')::numeric<=0 OR (e->>'amount')::numeric<>round((e->>'amount')::numeric,2)) THEN
    RAISE EXCEPTION 'Enter a valid amount for each account'; END IF;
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
    -- As much as possible goes straight to the recipient, unless the admin entered less for
    -- this account. What is left goes to the next recipient, and then to our own account.
    v_direct:=least(v_pays,(c.quote->>'recipient_amount')::numeric-public.exchange_request_direct_total(c.id),
      (SELECT min((e->>'amount')::numeric) FROM jsonb_array_elements(v_limits) e WHERE e->>'payer'=a.id::text AND e->>'payee'=c.id::text));
    v_back:=CASE WHEN v_prefunded THEN 0 ELSE least(v_needs,(c.quote->>'funding_total')::numeric,
      (SELECT min((e->>'amount')::numeric) FROM jsonb_array_elements(v_limits) e WHERE e->>'payer'=c.id::text AND e->>'payee'=a.id::text)) END;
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

-- Changes what one recipient gets, through the ordinary final-amount function: the same
-- rate, limits, history and audit log. The customer's own payment stays as it is.
CREATE OR REPLACE FUNCTION public.set_matched_recipient_amount(
  p_actor_id uuid,p_request_id uuid,p_expected_version integer,p_command_key uuid,p_amount numeric,p_date_jalali text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET timezone='Australia/Sydney' AS $$
DECLARE r public.exchange_requests%ROWTYPE; v_account uuid; v_result jsonb;
BEGIN
  IF public.exchange_request_is_admin(p_actor_id) IS NOT TRUE THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
  SELECT * INTO r FROM public.exchange_requests WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request unavailable' USING ERRCODE='42501'; END IF;
  SELECT result INTO v_result FROM public.exchange_request_commands WHERE request_id=r.id AND command_key=p_command_key;
  IF FOUND THEN RETURN v_result; END IF;
  IF r.status<>'ready' OR r.funding_status<>'confirmed' OR EXISTS(SELECT 1 FROM public.exchange_request_executions WHERE request_id=r.id) THEN
    RAISE EXCEPTION 'The payout of % has already started, so its recipient amount can no longer change',r.reference_code; END IF;
  SELECT account_id INTO v_account FROM public.exchange_request_effective_payments
    WHERE request_id=r.id AND amount>0 ORDER BY amount DESC,created_at DESC,id DESC LIMIT 1;
  RETURN public.finalize_exchange_request_funds(p_actor_id,r.id,p_expected_version,p_command_key,jsonb_build_object(
    'send_email',false,'date_jalali',p_date_jalali,'receiver_account_id',v_account,
    'final_funding_total',(r.quote->>'funding_total')::numeric,'final_recipient_amount',p_amount));
END;
$$;
REVOKE ALL ON FUNCTION public.set_matched_recipient_amount(uuid,uuid,integer,uuid,numeric,text) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.finalize_matched_request_funds(
  p_actor_id uuid,p_request_id uuid,p_expected_version integer,p_command_key uuid,p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET timezone='Australia/Sydney' AS $$
DECLARE r public.exchange_requests%ROWTYPE; x public.exchange_request_match_members%ROWTYPE; m public.exchange_request_matches%ROWTYPE;
  l public.exchange_request_match_legs%ROWTYPE; p public.exchange_requests%ROWTYPE; v_own public.bank_accounts%ROWTYPE;
  v_clearing uuid; v_result jsonb; v_ledger uuid; v_payload jsonb; v_before jsonb; v_direct_before jsonb:='{}'; v_id uuid;
  v_funding numeric; v_recipient numeric; v_excess numeric; v_cut numeric; v_amount numeric; v_now numeric; v_new numeric; v_agreed numeric;
BEGIN
  IF public.exchange_request_is_admin(p_actor_id) IS NOT TRUE THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR COALESCE(p_payload->>'date_jalali','') !~ '^[0-9]{4}/[0-9]{2}/[0-9]{2}$' THEN
    RAISE EXCEPTION 'Missing accounting date'; END IF;
  SELECT * INTO r FROM public.exchange_requests WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request unavailable' USING ERRCODE='42501'; END IF;
  -- A retry of a saved command returns what was recorded and records nothing again.
  SELECT result INTO v_result FROM public.exchange_request_commands WHERE request_id=r.id AND command_key=p_command_key;
  IF FOUND THEN RETURN v_result; END IF;
  SELECT x2.* INTO x FROM public.exchange_request_match_members x2 JOIN public.exchange_request_matches m2 ON m2.id=x2.match_id WHERE x2.request_id=r.id AND m2.status='active' ORDER BY x2.prefunded LIMIT 1;
  SELECT * INTO m FROM public.exchange_request_matches WHERE id=x.match_id FOR UPDATE;
  IF NOT FOUND OR m.status<>'active' THEN RAISE EXCEPTION 'This request is not in an active direct settlement'; END IF;
  IF x.prefunded THEN RAISE EXCEPTION 'This customer''s payment is already confirmed'; END IF;
  IF x.role='counterpart' AND NOT EXISTS(SELECT 1 FROM public.exchange_request_match_members WHERE match_id=m.id AND role='anchor' AND funded_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Verify the Toman payment of the matched request first'; END IF;
  v_clearing:=public.direct_settlement_account(r.quote->>'funding_currency');
  v_funding:=(r.quote->>'funding_total')::numeric;

  -- What really arrived in each account. Every transfer of this customer must be listed once.
  SELECT jsonb_agg(jsonb_build_object('id',id,'payee',payee_request_id,'amount',amount) ORDER BY position) INTO v_before
    FROM public.exchange_request_match_legs WHERE payer_request_id=r.id AND match_id=m.id;
  FOR v_id IN SELECT DISTINCT payee_request_id FROM public.exchange_request_match_legs WHERE payer_request_id=r.id AND match_id=m.id AND payee_request_id IS NOT NULL LOOP
    v_direct_before:=v_direct_before||jsonb_build_object(v_id::text,public.exchange_request_direct_total(v_id));
  END LOOP;
  IF p_payload ? 'leg_amounts' THEN
    IF jsonb_typeof(p_payload->'leg_amounts') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'leg_amounts')<>jsonb_array_length(v_before)
      OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_payload->'leg_amounts') e WHERE jsonb_typeof(e) IS DISTINCT FROM 'object' OR jsonb_typeof(e->'amount') IS DISTINCT FROM 'number')
      OR EXISTS(SELECT 1 FROM jsonb_array_elements(v_before) b
        WHERE (SELECT count(*) FROM jsonb_array_elements(p_payload->'leg_amounts') e WHERE e->>'id'=b->>'id')<>1) THEN
      RAISE EXCEPTION 'MATCH_CHANGED: The transfers of this customer changed. Refresh and enter the amounts again'; END IF;
    v_funding:=0;
    FOR l IN SELECT * FROM public.exchange_request_match_legs WHERE payer_request_id=r.id AND match_id=m.id ORDER BY position LOOP
      SELECT (e->>'amount')::numeric INTO v_amount FROM jsonb_array_elements(p_payload->'leg_amounts') e WHERE e->>'id'=l.id::text;
      IF v_amount<0 OR v_amount>90071992547409 OR v_amount<>round(v_amount,CASE WHEN l.currency='IRT' THEN 0 ELSE 2 END) THEN
        RAISE EXCEPTION 'Use whole Toman and at most two AUD decimal places'; END IF;
      v_funding:=v_funding+v_amount;
      CONTINUE WHEN v_amount=l.amount;
      IF l.payee_request_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.exchange_requests WHERE id=l.payee_request_id AND status='completed') THEN
        RAISE EXCEPTION '% is already completed, so the payment to its recipient can no longer change',
          (SELECT reference_code FROM public.exchange_requests WHERE id=l.payee_request_id); END IF;
      IF v_amount=0 THEN
        -- Not paid at all: the transfer leaves the settlement; the audit log below keeps it.
        IF l.ledger_id IS NOT NULL THEN DELETE FROM public.ledger WHERE id=l.ledger_id; END IF;
        DELETE FROM public.exchange_request_match_legs WHERE id=l.id;
      ELSE
        UPDATE public.exchange_request_match_legs SET amount=v_amount,agreed_amount=COALESCE(agreed_amount,l.amount) WHERE id=l.id;
      END IF;
    END LOOP;
    IF v_funding<=0 THEN RAISE EXCEPTION 'Enter the amount this customer paid'; END IF;
  END IF;

  -- What this customer's own recipient gets, never less than other customers already pay there.
  IF p_payload ? 'final_recipient_amount' THEN
    IF jsonb_typeof(p_payload->'final_recipient_amount') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'Enter the final recipient amount'; END IF;
    v_recipient:=(p_payload->>'final_recipient_amount')::numeric;
  ELSE v_recipient:=greatest((r.quote->>'recipient_amount')::numeric,public.exchange_request_direct_total(r.id)); END IF;
  v_excess:=public.exchange_request_direct_total(r.id)-v_recipient;
  IF v_excess>0 THEN
    -- Customers who have not been approved yet have seen no amount, so theirs can still change.
    FOR l IN SELECT l2.* FROM public.exchange_request_match_legs l2 JOIN public.exchange_request_matches m2 ON m2.id=l2.match_id
        JOIN public.exchange_requests p2 ON p2.id=l2.payer_request_id JOIN public.exchange_request_match_members x2 ON x2.match_id=l2.match_id AND x2.request_id=l2.payer_request_id
        WHERE l2.payee_request_id=r.id AND m2.status='active' AND l2.verified_at IS NULL AND p2.payment_approved_at IS NULL
        ORDER BY x2.position DESC FOR UPDATE OF p2,l2 LOOP
      EXIT WHEN v_excess<=0;
      v_cut:=least(v_excess,l.amount);
      UPDATE public.exchange_request_match_legs SET amount=amount+v_cut,agreed_amount=COALESCE(agreed_amount,amount)
        WHERE match_id=l.match_id AND payer_request_id=l.payer_request_id AND payee_request_id IS NULL;
      IF NOT FOUND THEN
        INSERT INTO public.exchange_request_match_legs(match_id,payer_request_id,payee_request_id,currency,amount,position,account_snapshot)
          SELECT l.match_id,l.payer_request_id,NULL,l.currency,v_cut,l.position+1,payment_details FROM public.exchange_requests WHERE id=l.payer_request_id;
      END IF;
      IF v_cut=l.amount THEN DELETE FROM public.exchange_request_match_legs WHERE id=l.id;
      ELSE UPDATE public.exchange_request_match_legs SET amount=amount-v_cut,agreed_amount=COALESCE(agreed_amount,amount) WHERE id=l.id; END IF;
      v_excess:=v_excess-v_cut;
    END LOOP;
    IF v_excess>0 THEN RAISE EXCEPTION 'Other customers already pay this recipient %. The recipient amount cannot be lower',public.exchange_request_direct_total(r.id); END IF;
  END IF;

  IF EXISTS(SELECT 1 FROM public.exchange_request_match_legs WHERE payer_request_id=r.id AND match_id=m.id AND payee_request_id IS NULL) THEN
    SELECT * INTO v_own FROM public.bank_accounts WHERE id=NULLIF(p_payload->>'own_account_id','')::uuid FOR SHARE;
    IF NOT FOUND OR v_own.currency IS DISTINCT FROM r.quote->>'funding_currency' OR v_own.direct_settlement THEN
      RAISE EXCEPTION 'Choose the account that received the transfer to our account'; END IF;
  END IF;
  v_payload:=(p_payload-'own_account_id'-'leg_amounts')||jsonb_build_object('final_funding_total',v_funding,
    'final_recipient_amount',v_recipient,'receiver_account_id',v_clearing);
  IF NOT v_payload ? 'send_email' THEN v_payload:=v_payload||'{"send_email":false}'; END IF;
  v_result:=public.finalize_exchange_request_funds(p_actor_id,r.id,p_expected_version,p_command_key,v_payload);
  FOR l IN SELECT * FROM public.exchange_request_match_legs WHERE payer_request_id=r.id AND match_id=m.id ORDER BY position LOOP
    v_ledger:=l.ledger_id;
    IF l.payee_request_id IS NULL THEN
      -- The transfer to our own account keeps one ledger row, also when its amount is corrected later.
      UPDATE public.ledger SET amount_aud=CASE WHEN l.currency='AUD' THEN l.amount ELSE 0 END,amount_toman=CASE WHEN l.currency='IRT' THEN l.amount ELSE 0 END,
        recipient=v_own.account_name,receiver_account_id=v_own.id WHERE id=v_ledger;
      IF NOT FOUND THEN
        INSERT INTO public.ledger(transaction_id,date_gregorian,date_jalali,type,entry_type,exchange_rate,amount_aud,amount_toman,
          sender,recipient,fee_aud,payer_account_id,receiver_account_id,notes,created_by)
        VALUES(NULL,current_date,p_payload->>'date_jalali','buy_aud','transfer',(r.quote->>'applied_rate')::numeric,
          CASE WHEN l.currency='AUD' THEN l.amount ELSE 0 END,CASE WHEN l.currency='IRT' THEN l.amount ELSE 0 END,
          r.quote->'sender_snapshot'->>'name',v_own.account_name,0,v_clearing,v_own.id,
          'Direct settlement '||r.reference_code||': part paid to our account',p_actor_id) RETURNING id INTO v_ledger;
      END IF;
    END IF;
    UPDATE public.exchange_request_match_legs SET verified_at=COALESCE(verified_at,now()),verified_by=COALESCE(verified_by,p_actor_id),
      received_account_id=CASE WHEN l.payee_request_id IS NULL THEN v_own.id ELSE v_clearing END,ledger_id=v_ledger WHERE id=l.id;
  END LOOP;
  UPDATE public.exchange_request_match_members SET funded_at=COALESCE(funded_at,now()) WHERE match_id=m.id AND request_id=r.id;

  -- A recipient who got more than agreed keeps it: that request records what really arrived.
  -- One whose own payment is still to come takes the higher amount when it is verified.
  FOR v_id IN SELECT jsonb_object_keys(v_direct_before)::uuid ORDER BY 1 LOOP
    SELECT * INTO p FROM public.exchange_requests WHERE id=v_id FOR UPDATE;
    CONTINUE WHEN p.funding_status<>'confirmed' OR p.status='completed';
    v_now:=(p.quote->>'recipient_amount')::numeric; v_new:=public.exchange_request_direct_total(p.id);
    v_agreed:=COALESCE((p.original_quote->>'recipient_amount')::numeric,v_now);
    -- An amount raised by an earlier entry follows the correction back down.
    v_amount:=CASE WHEN v_new>v_now THEN v_new
      WHEN v_now>v_agreed AND v_now=(v_direct_before->>(v_id::text))::numeric THEN greatest(v_new,v_agreed) ELSE v_now END;
    IF v_amount<>v_now THEN
      PERFORM public.set_matched_recipient_amount(p_actor_id,p.id,p.version,md5(p_command_key::text||p.id::text)::uuid,v_amount,p_payload->>'date_jalali');
    END IF;
  END LOOP;
  IF p_payload ? 'leg_amounts' THEN
    INSERT INTO public.audit_logs(actor_id,actor_email,action,target_type,target_id,old_value,new_value)
      VALUES(p_actor_id,(SELECT email FROM auth.users WHERE id=p_actor_id),'DIRECT_SETTLEMENT_AMOUNTS_EDITED','exchange_requests',r.id::text,
        jsonb_build_object('match_id',m.id,'legs',v_before,'recipient_amount',(r.quote->>'recipient_amount')::numeric),
        jsonb_build_object('match_id',m.id,'legs',p_payload->'leg_amounts','recipient_amount',v_recipient,'command_key',p_command_key));
  END IF;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_matched_request(
  p_actor_id uuid,p_request_id uuid,p_expected_version integer,p_command_key uuid,p_action text,p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET timezone='Australia/Sydney' AS $$
DECLARE r public.exchange_requests%ROWTYPE; x public.exchange_request_match_members%ROWTYPE; m public.exchange_request_matches%ROWTYPE;
  v_direct numeric; v_shortfall numeric; v_own public.bank_accounts%ROWTYPE; v_payout uuid; v_collection uuid; v_result jsonb; v_ledger uuid;
  v_version integer:=p_expected_version; v_final numeric; v_key uuid:=md5(p_command_key::text||':recipient')::uuid;
BEGIN
  IF public.exchange_request_is_admin(p_actor_id) IS NOT TRUE THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
  IF p_action NOT IN ('complete','reconcile_complete') OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR COALESCE(p_payload->>'date_jalali','') !~ '^[0-9]{4}/[0-9]{2}/[0-9]{2}$' THEN RAISE EXCEPTION 'Invalid completion'; END IF;
  SELECT * INTO r FROM public.exchange_requests WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request unavailable' USING ERRCODE='42501'; END IF;
  -- With two matches, the one that uses the recipient side decides how the payout is recorded.
  SELECT x2.* INTO x FROM public.exchange_request_match_members x2 JOIN public.exchange_request_matches m2 ON m2.id=x2.match_id
    WHERE x2.request_id=r.id AND m2.status='active' ORDER BY x2.prefunded DESC LIMIT 1;
  SELECT * INTO m FROM public.exchange_request_matches WHERE id=x.match_id FOR UPDATE;
  IF NOT FOUND OR m.status<>'active' THEN RAISE EXCEPTION 'This request is not in an active direct settlement'; END IF;
  IF x.funded_at IS NULL AND NOT x.prefunded THEN RAISE EXCEPTION 'Verify this customer''s payment first'; END IF;
  IF EXISTS(SELECT 1 FROM public.exchange_request_match_legs l JOIN public.exchange_request_matches m2 ON m2.id=l.match_id
      WHERE l.payee_request_id=r.id AND m2.status<>'released' AND l.verified_at IS NULL) THEN
    RAISE EXCEPTION 'The other customer''s payment to this recipient is not verified yet'; END IF;
  v_direct:=public.exchange_request_direct_total(r.id);
  -- The rest we really paid can differ from the agreed one; the request then records the real total.
  IF p_payload ? 'final_recipient_amount' THEN
    IF jsonb_typeof(p_payload->'final_recipient_amount') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'Enter the final recipient amount'; END IF;
    v_final:=(p_payload->>'final_recipient_amount')::numeric;
    IF v_final<v_direct THEN RAISE EXCEPTION 'Other customers already pay this recipient %. The recipient amount cannot be lower',v_direct; END IF;
    IF v_final<>(r.quote->>'recipient_amount')::numeric OR EXISTS(SELECT 1 FROM public.exchange_request_commands WHERE request_id=r.id AND command_key=v_key) THEN
      v_result:=public.set_matched_recipient_amount(p_actor_id,r.id,p_expected_version,v_key,v_final,p_payload->>'date_jalali');
      v_version:=(v_result->>'version')::integer;
      SELECT * INTO r FROM public.exchange_requests WHERE id=p_request_id;
    END IF;
  END IF;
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
  v_result:=public.transition_exchange_request(p_actor_id,r.id,v_version,p_command_key,p_action,
    (p_payload-'shortfall_account_id'-'final_recipient_amount')||jsonb_build_object('payer_account_id',v_payout,'receiver_account_id',v_collection,'transfer_method','free'));
  PERFORM set_config('app.direct_settlement_completion','',true);
  IF v_shortfall>0 AND x.shortfall_ledger_id IS NULL THEN
    INSERT INTO public.ledger(transaction_id,date_gregorian,date_jalali,type,entry_type,exchange_rate,amount_aud,amount_toman,
      sender,recipient,fee_aud,payer_account_id,receiver_account_id,notes,created_by)
    VALUES(NULL,current_date,p_payload->>'date_jalali','buy_aud','transfer',(r.quote->>'applied_rate')::numeric,
      CASE WHEN r.quote->>'recipient_currency'='AUD' THEN v_shortfall ELSE 0 END,CASE WHEN r.quote->>'recipient_currency'='IRT' THEN v_shortfall ELSE 0 END,
      v_own.account_name,COALESCE(r.quote->'recipient_snapshot'->>'full_name',r.quote->'recipient_snapshot'->>'account_name',
        r.quote->>'institution_name',r.quote->'recipient_snapshot'->>'label',''),0,v_own.id,v_payout,
      'Direct settlement '||r.reference_code||': rest paid from our account',p_actor_id) RETURNING id INTO v_ledger;
    UPDATE public.exchange_request_match_members SET shortfall_ledger_id=v_ledger WHERE match_id=m.id AND request_id=r.id;
  END IF;
  UPDATE public.exchange_request_matches m2 SET status='settled',settled_at=now()
    WHERE m2.status='active' AND EXISTS(SELECT 1 FROM public.exchange_request_match_members x2 WHERE x2.match_id=m2.id AND x2.request_id=r.id)
      AND NOT EXISTS(SELECT 1 FROM public.exchange_request_match_members x2 JOIN public.exchange_requests r2 ON r2.id=x2.request_id
        WHERE x2.match_id=m2.id AND r2.status<>'completed');
  RETURN v_result;
END;
$$;

NOTIFY pgrst,'reload schema';
COMMIT;
