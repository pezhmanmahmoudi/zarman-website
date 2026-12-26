-- Undo a request approval (Pezhman, 26 Dec 2026). Run after migration 80; it does not
-- depend on migration 81 and can be run before or after it.
--
-- An approved request whose customer has not paid, sent a receipt or been paid in any
-- way goes back to the step before approval (Request approval):
-- * the approval and its payment window are removed, so the customer no longer sees
--   where to pay and the deadline sweep no longer expires it;
-- * approving again opens a new payment window, as a first approval does;
-- * the direct settlement made with the approval is released too (his ask, 26 Dec), so
--   approving again the customer pays our own account. As with any release, neither
--   request is matched again. It is refused once money moved in the settlement;
-- * the reason stays internal; the customer sees only that the approval was withdrawn.
-- Installation changes no requests.
BEGIN;

-- Extend the installed emitter without replacing its email/realtime fixes.
DO $patch$
DECLARE v_definition text; v_marker text := 'v_public := p_event_type IN (';
BEGIN
  v_definition := pg_get_functiondef('public.emit_exchange_request_event(uuid,text,uuid,text)'::regprocedure);
  IF position(v_marker || '''approval_undone'',' IN v_definition) = 0 THEN
    IF length(v_definition)-length(replace(v_definition,v_marker,'')) <> length(v_marker) THEN
      RAISE EXCEPTION 'Review the request event emitter before applying migration 82';
    END IF;
    EXECUTE replace(v_definition,v_marker,v_marker || '''approval_undone'',');
  END IF;
END;
$patch$;

CREATE OR REPLACE FUNCTION public.undo_exchange_request_approval(
  p_actor_id uuid,p_request_id uuid,p_expected_version integer,p_command_key uuid,p_payload jsonb DEFAULT '{}'
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET timezone='UTC' AS $$
DECLARE
  r public.exchange_requests%ROWTYPE; v_transaction public.transactions%ROWTYPE;
  v_command public.exchange_request_commands%ROWTYPE; v_member public.exchange_request_match_members%ROWTYPE;
  v_reason text; v_fingerprint text; v_result jsonb; v_status text; v_matches uuid[]:='{}'; v_match uuid;
  v_previous text:=current_setting('app.exchange_request_write',true);
  v_previous_email text:=current_setting('app.exchange_request_send_email',true);
BEGIN
  IF public.exchange_request_is_admin(p_actor_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501';
  END IF;
  IF p_request_id IS NULL OR p_expected_version IS NULL OR p_expected_version<1 OR p_command_key IS NULL
    OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_payload->'send_email') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(p_payload->'message') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'Enter the reason and choose whether to send an email';
  END IF;
  v_reason:=NULLIF(btrim(p_payload->>'message'),'');
  IF v_reason IS NULL OR char_length(v_reason) NOT BETWEEN 3 AND 2000 THEN
    RAISE EXCEPTION 'Enter a reason of 3 to 2000 characters';
  END IF;

  -- Match admission, settlement and deadline lock order.
  PERFORM 1 FROM public.exchange_request_settings WHERE id FOR UPDATE;
  SELECT * INTO r FROM public.exchange_requests WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request unavailable' USING ERRCODE='42501'; END IF;
  v_fingerprint:=md5(jsonb_build_object('actor',p_actor_id,'action','undo_approval','payload',p_payload,'version',p_expected_version)::text);
  SELECT * INTO v_command FROM public.exchange_request_commands WHERE request_id=r.id AND command_key=p_command_key;
  IF FOUND THEN
    IF v_command.fingerprint<>v_fingerprint THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT: Command key reused'; END IF;
    RETURN v_command.result;
  END IF;
  IF r.version<>p_expected_version THEN RAISE EXCEPTION 'REQUEST_CONFLICT: Reload request' USING ERRCODE='PT409'; END IF;
  IF r.payment_approved_at IS NULL THEN RAISE EXCEPTION 'This request is not approved'; END IF;
  IF r.status NOT IN ('submitted','under_review','action_required','awaiting_funds') THEN
    RAISE EXCEPTION 'Only an approved request that is still waiting for the customer''s payment can go back to approval';
  END IF;
  IF r.pricing_pending_acceptance THEN
    RAISE EXCEPTION 'The customer has not answered the revised amounts yet. Wait for their answer first';
  END IF;
  -- Money that may have moved is reconciled, never undone.
  IF r.evidence_submitted_at IS NOT NULL OR EXISTS(SELECT 1 FROM public.exchange_request_receipts WHERE request_id=r.id) THEN
    RAISE EXCEPTION 'The customer has already sent a payment receipt. Check the payment instead of undoing the approval';
  END IF;
  IF r.funding_status<>'unpaid' OR r.funding_received<>0 OR r.funds_confirmed_at IS NOT NULL OR r.ready_at IS NOT NULL
    OR r.handling_started_at IS NOT NULL OR r.priority_fee_status NOT IN ('unpaid','not_applicable')
    OR EXISTS(SELECT 1 FROM public.exchange_request_payments WHERE request_id=r.id)
    OR EXISTS(SELECT 1 FROM public.exchange_request_refunds WHERE request_id=r.id)
    OR EXISTS(SELECT 1 FROM public.exchange_request_executions WHERE request_id=r.id)
    OR EXISTS(SELECT 1 FROM public.exchange_request_fee_entries WHERE request_id=r.id)
    OR EXISTS(SELECT 1 FROM public.exchange_request_completion_receipts WHERE request_id=r.id)
    OR EXISTS(SELECT 1 FROM public.ledger WHERE transaction_id=r.transaction_id)
    OR EXISTS(SELECT 1 FROM public.bank_transfer_fee_accruals WHERE transaction_id=r.transaction_id) THEN
    RAISE EXCEPTION 'A payment is already recorded on this request. Correct the payment instead of undoing the approval';
  END IF;
  SELECT * INTO v_transaction FROM public.transactions WHERE id=r.transaction_id FOR UPDATE;
  IF NOT FOUND OR v_transaction.status<>'pending' OR v_transaction.approved_at IS NOT NULL THEN
    RAISE EXCEPTION 'The linked transaction needs reconciliation before the approval can be undone';
  END IF;
  -- Direct settlement: what this customer pays is released with the approval, so only
  -- while nobody in that match has paid or been approved after this customer's payment.
  FOR v_member IN SELECT x.* FROM public.exchange_request_match_members x JOIN public.exchange_request_matches m ON m.id=x.match_id
    WHERE x.request_id=r.id AND NOT x.prefunded AND m.status='active' ORDER BY x.match_id LOOP
    PERFORM 1 FROM public.exchange_request_matches WHERE id=v_member.match_id FOR UPDATE;
    IF EXISTS(SELECT 1 FROM public.exchange_request_match_members x JOIN public.exchange_requests o ON o.id=x.request_id
        WHERE x.match_id=v_member.match_id AND (x.funded_at IS NOT NULL
          OR (NOT x.prefunded AND (o.funding_status<>'unpaid' OR (x.request_id<>r.id AND o.payment_approved_at IS NOT NULL)))))
      OR EXISTS(SELECT 1 FROM public.exchange_request_match_legs l WHERE l.match_id=v_member.match_id AND l.verified_at IS NOT NULL) THEN
      RAISE EXCEPTION 'Money has already moved in this direct settlement, so the approval can no longer be undone';
    END IF;
    v_matches:=v_matches||v_member.match_id;
  END LOOP;

  -- An open question to the customer stays open; otherwise the request waits for approval.
  v_status:=CASE WHEN r.customer_action_required IS NOT NULL THEN 'action_required' ELSE 'under_review' END;
  PERFORM set_config('app.exchange_request_write','on',true);
  UPDATE public.exchange_requests SET payment_approved_at=NULL,funding_due_at=NULL,clearance_due_at=NULL,
    status=v_status,owner_id=p_actor_id,
    action_required=CASE WHEN v_status='action_required' THEN action_required ELSE NULL END,
    version=version+1,updated_at=now()
    WHERE id=r.id RETURNING to_jsonb(exchange_requests.*) INTO v_result;
  FOREACH v_match IN ARRAY v_matches LOOP
    PERFORM public.release_exchange_request_match(p_actor_id,v_match,left('Approval undone: '||v_reason,500));
  END LOOP;
  PERFORM set_config('app.exchange_request_send_email',p_payload->>'send_email',true);
  -- The reason stays internal; the customer sees only that the approval was withdrawn.
  PERFORM public.emit_exchange_request_event(r.id,'approval_undone',p_actor_id,v_reason);
  INSERT INTO public.audit_logs(actor_id,actor_email,action,target_type,target_id,old_value,new_value)
    VALUES(p_actor_id,(SELECT email FROM auth.users WHERE id=p_actor_id),'REQUEST_APPROVAL_UNDONE','exchange_requests',r.id::text,
      jsonb_build_object('status',r.status,'version',r.version,'payment_approved_at',r.payment_approved_at,
        'funding_due_at',r.funding_due_at,'clearance_due_at',r.clearance_due_at),
      jsonb_build_object('status',v_result->'status','version',v_result->'version','payment_approved_at',NULL,
        'reason',v_reason,'command_key',p_command_key,'send_email',p_payload->'send_email','released_matches',to_jsonb(v_matches)));
  INSERT INTO public.exchange_request_commands(request_id,command_key,actor_id,fingerprint,result)
    VALUES(r.id,p_command_key,p_actor_id,v_fingerprint,v_result);
  PERFORM set_config('app.exchange_request_write',COALESCE(v_previous,''),true);
  PERFORM set_config('app.exchange_request_send_email',COALESCE(v_previous_email,''),true);
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.undo_exchange_request_approval(uuid,uuid,integer,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.undo_exchange_request_approval(uuid,uuid,integer,uuid,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
