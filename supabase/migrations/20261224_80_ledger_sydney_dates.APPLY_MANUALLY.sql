-- Ledger rows written by request steps use the Sydney calendar day (Pezhman, 24 Dec 2026).
--
-- These functions dated their rows with the UTC day, so a request completed
-- before 11 AM Sydney (10 AM in winter) was recorded on the previous day, and on
-- the first of a month in the previous month. Running them in Sydney time makes
-- current_date, created_at::date and date_trunc('month', now()) the Sydney day
-- and month:
-- * the Buy/Sell AUD row of a completed request, and its bank transfer fee month;
-- * the express fee rows;
-- * the direct settlement transfers to and from our own accounts;
-- * the monthly bank fee review, so its months match the fees above.
-- Nothing else in these functions depends on the time zone (checked on the live
-- database, 24 Dec 2026). Existing ledger rows are not changed. The site sends the
-- Jalali date in Sydney time from the same release.
-- Safe to run more than once. Install after migration 79.
BEGIN;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.transition_exchange_request_accounting_core(uuid,uuid,integer,uuid,text,jsonb)',
    'public.post_exchange_request_fee_cash(uuid)',
    'public.finalize_matched_request_funds(uuid,uuid,integer,uuid,jsonb)',
    'public.complete_matched_request(uuid,uuid,integer,uuid,text,jsonb)',
    'public.get_monthly_bank_fee_review(date)',
    'public.post_monthly_bank_fee_review(date,jsonb,uuid,text)'
  ] LOOP
    IF to_regprocedure(f) IS NULL THEN
      RAISE NOTICE 'Skipped %: not installed', f;
    ELSE
      EXECUTE format('ALTER FUNCTION %s SET timezone = %L', f, 'Australia/Sydney');
    END IF;
  END LOOP;
END;
$$;

COMMIT;

-- Check after installing: every row should show TimeZone=Australia/Sydney.
-- SELECT p.oid::regprocedure, p.proconfig FROM pg_proc p
--   WHERE p.proname IN ('transition_exchange_request_accounting_core','post_exchange_request_fee_cash',
--     'finalize_matched_request_funds','complete_matched_request','get_monthly_bank_fee_review','post_monthly_bank_fee_review');
