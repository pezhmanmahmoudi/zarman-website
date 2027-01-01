-- Special rates on the website (Pezhman, 1 Jan 2027): a better rate for one direction on the rate
-- board, the calculator and the transfer form, until he takes it off.
-- Install BEFORE the website code that uses it; the code before it ignores the new columns.
-- Safe to run again. Installing changes no rate.
--
-- It lives in the day's own rate row, so a forgotten special rate ends by itself when the next
-- day's rates are saved. The website only uses it while it is better than the day's rate.
BEGIN;

ALTER TABLE public.rates_history
  ADD COLUMN IF NOT EXISTS special_sell_aud bigint,
  ADD COLUMN IF NOT EXISTS special_buy_aud bigint;

ALTER TABLE public.rates_history DROP CONSTRAINT IF EXISTS rates_history_special_check;
ALTER TABLE public.rates_history ADD CONSTRAINT rates_history_special_check
  CHECK ((special_sell_aud IS NULL OR special_sell_aud > 0) AND (special_buy_aud IS NULL OR special_buy_aud > 0));

COMMENT ON COLUMN public.rates_history.special_sell_aud IS 'Iran to Australia: special rate in Toman, below sell_aud. NULL = none.';
COMMENT ON COLUMN public.rates_history.special_buy_aud IS 'Australia to Iran: special rate in Toman, above buy_aud. NULL = none.';

COMMIT;

NOTIFY pgrst, 'reload schema';
