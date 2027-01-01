-- Each direction has its own transfer-fee threshold (Pezhman, 1 Jan 2027): Australia to Iran
-- under AUD 1,000 pays the flat fee, Iran to Australia under AUD 500 pays it.
-- Install BEFORE the website code that reads it; the code before it ignores the new column.
-- Safe to run again.
--
-- * fee_threshold stays the Australia to Iran threshold (customer sells AUD).
-- * fee_threshold_buy_aud is the Iran to Australia threshold (customer buys AUD). Empty means
--   the same as fee_threshold, so installing this changes no fee until a value is saved in
--   admin Settings.
BEGIN;

ALTER TABLE public.rates_history ADD COLUMN IF NOT EXISTS fee_threshold_buy_aud numeric;

ALTER TABLE public.rates_history DROP CONSTRAINT IF EXISTS rates_history_fee_threshold_buy_aud_check;
ALTER TABLE public.rates_history ADD CONSTRAINT rates_history_fee_threshold_buy_aud_check
  CHECK (fee_threshold_buy_aud IS NULL OR fee_threshold_buy_aud >= 0);

COMMENT ON COLUMN public.rates_history.fee_threshold IS
  'Australia to Iran (customer sells AUD): amounts under it pay applied_fee.';
COMMENT ON COLUMN public.rates_history.fee_threshold_buy_aud IS
  'Iran to Australia (customer buys AUD): amounts under it pay applied_fee. NULL = same as fee_threshold.';

COMMIT;
