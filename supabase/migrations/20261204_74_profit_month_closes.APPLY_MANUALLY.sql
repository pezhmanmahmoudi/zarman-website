-- Month-end close for the profit statement.
--
-- Money held in toman is valued in AUD at the buy rate of the period's last day
-- (IAS 21 / AASB 121 "closing rate"). Without a close, a past month-end is valued
-- from that day's AUD purchases, or the Settings rate recorded for it. Closing a
-- month fixes that rate after an admin confirms it, so the month's profit and the
-- next month's opening no longer move with later rate data. The profit at the
-- moment of closing is kept, so the profit page can show any later change against it.
--
-- One row per closed month; reopening a month deletes its row (both are audit-logged
-- by the app). Server (service role) access only.
-- Apply before deploying the matching app build. Rollback: supabase/rollbacks/20261204_74_*.
BEGIN;

CREATE TABLE IF NOT EXISTS public.profit_month_closes (
  month text PRIMARY KEY CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  closing_date date NOT NULL,
  closing_buy_rate numeric NOT NULL CHECK (closing_buy_rate > 0),
  suggested_rate numeric CHECK (suggested_rate IS NULL OR suggested_rate > 0),
  suggested_source text CHECK (suggested_source IS NULL OR suggested_source IN ('trades', 'settings')),
  net_aud numeric NOT NULL,
  realized_aud numeric NOT NULL,
  paper_aud numeric NOT NULL,
  note text CHECK (note IS NULL OR length(note) <= 500),
  closed_by uuid NOT NULL,
  closed_by_email text,
  closed_at timestamptz NOT NULL DEFAULT now(),
  -- The closing rate belongs to the month's last day.
  CHECK (closing_date = (make_date(substr(month, 1, 4)::int, substr(month, 6, 2)::int, 1) + interval '1 month' - interval '1 day')::date)
);

ALTER TABLE public.profit_month_closes ENABLE ROW LEVEL SECURITY;  -- server (service role) only
REVOKE ALL ON TABLE public.profit_month_closes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.profit_month_closes TO service_role;

COMMIT;
