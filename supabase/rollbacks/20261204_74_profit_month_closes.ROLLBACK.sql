-- Rollback of 20261204_74_profit_month_closes.APPLY_MANUALLY.sql.
-- Deletes every month close. Past month-ends go back to being valued from that
-- day's AUD purchases, or the Settings rate recorded for it.
BEGIN;
DROP TABLE IF EXISTS public.profit_month_closes;
COMMIT;
