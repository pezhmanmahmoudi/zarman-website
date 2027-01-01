-- Rollback of 20270101_84_fee_threshold_per_direction.APPLY_MANUALLY.sql.
-- Run only after the website code that reads the column is gone: both directions then use
-- fee_threshold again.
BEGIN;
ALTER TABLE public.rates_history DROP CONSTRAINT IF EXISTS rates_history_fee_threshold_buy_aud_check;
ALTER TABLE public.rates_history DROP COLUMN IF EXISTS fee_threshold_buy_aud;
COMMIT;
