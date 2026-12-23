-- Direct settlement, part five (24 Dec 2026). Run after migration 78; do not run 75 to 78 again.
--
-- Completing an international payment that is in a direct settlement failed: an institution
-- has no account holder name, and the ledger row for our payout needs a recipient.
-- The institution's own name is now used. Nothing else changes, and no existing request,
-- match, payment or ledger row is touched.
BEGIN;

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
