-- A released request can be matched again (Pezhman, 26 Dec 2026). Run after migration 78;
-- it does not depend on 81 or 82 and can be run before or after them, and again safely.
--
-- Until now a request that had been in a direct settlement was never offered again, even
-- after the settlement was released. A release happens only before any money moved, so
-- now the request is treated as if it had never been matched:
-- * each side of a request (what the customer pays, what the recipient gets) is still in
--   at most one settlement that is in progress or settled; a released one no longer counts;
-- * the released settlement and its reason stay on record.
-- Installation changes no requests or payments; it only marks members of released
-- settlements as released.
BEGIN;

ALTER TABLE public.exchange_request_match_members ADD COLUMN IF NOT EXISTS released boolean NOT NULL DEFAULT false;
UPDATE public.exchange_request_match_members x SET released=true
  FROM public.exchange_request_matches m WHERE m.id=x.match_id AND m.status='released' AND NOT x.released;

-- Every release (by an admin, an undone approval, a cancelled or expired request) changes
-- the settlement's status, so the members follow it here.
CREATE OR REPLACE FUNCTION public.mark_exchange_request_match_members_released() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  UPDATE public.exchange_request_match_members SET released=true WHERE match_id=NEW.id AND NOT released;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_exchange_request_match_members_released() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS mark_exchange_request_match_members_released ON public.exchange_request_matches;
CREATE TRIGGER mark_exchange_request_match_members_released AFTER UPDATE OF status ON public.exchange_request_matches
FOR EACH ROW WHEN (NEW.status='released' AND OLD.status IS DISTINCT FROM 'released')
EXECUTE FUNCTION public.mark_exchange_request_match_members_released();

-- Each side once, among settlements that were not released.
DROP INDEX IF EXISTS public.exchange_request_match_members_paying_side;
DROP INDEX IF EXISTS public.exchange_request_match_members_recipient_side;
CREATE UNIQUE INDEX exchange_request_match_members_paying_side ON public.exchange_request_match_members(request_id) WHERE NOT prefunded AND NOT released;
CREATE UNIQUE INDEX exchange_request_match_members_recipient_side ON public.exchange_request_match_members(request_id) WHERE prefunded AND NOT released;

-- Same as migration 78, except that released settlements no longer count as a use.
CREATE OR REPLACE FUNCTION public.exchange_request_match_ineligibility(p_request public.exchange_requests,p_role text) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE q jsonb:=p_request.quote; a jsonb:=public.exchange_request_match_recipient_account(p_request);
  v_prefunded boolean:=p_role='counterpart' AND p_request.status='ready' AND p_request.funding_status='confirmed';
  v_international boolean:=public.exchange_request_is_international(p_request);
BEGIN
  -- Once the customer's own money has arrived, an earlier match used only their paying side.
  -- A released settlement does not count: no money moved in it.
  IF EXISTS(SELECT 1 FROM public.exchange_request_match_members x JOIN public.exchange_request_matches m ON m.id=x.match_id
      WHERE x.request_id=p_request.id AND m.status<>'released' AND (NOT v_prefunded OR x.prefunded OR x.funded_at IS NULL)) THEN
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

-- Verifying a matched payment looked up the request's member row without the settlement's
-- status; a request matched again also has a released row. Look in the active one only.
-- Patched in place, so the installed version (75 to 77, or 81) keeps everything else.
DO $patch$
DECLARE v_definition text;
  v_old text:='SELECT x2.* INTO x FROM public.exchange_request_match_members x2 WHERE x2.request_id=r.id ORDER BY x2.prefunded LIMIT 1;';
  v_new text:='SELECT x2.* INTO x FROM public.exchange_request_match_members x2 JOIN public.exchange_request_matches m2 ON m2.id=x2.match_id WHERE x2.request_id=r.id AND m2.status=''active'' ORDER BY x2.prefunded LIMIT 1;';
BEGIN
  v_definition:=pg_get_functiondef('public.finalize_matched_request_funds(uuid,uuid,integer,uuid,jsonb)'::regprocedure);
  IF position(v_new IN v_definition)=0 THEN
    IF length(v_definition)-length(replace(v_definition,v_old,''))<>length(v_old) THEN
      RAISE EXCEPTION 'Review finalize_matched_request_funds before applying migration 83';
    END IF;
    EXECUTE replace(v_definition,v_old,v_new);
  END IF;
END;
$patch$;

NOTIFY pgrst,'reload schema';
COMMIT;
