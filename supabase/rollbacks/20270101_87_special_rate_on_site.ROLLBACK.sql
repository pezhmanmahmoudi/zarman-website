-- Undoes migration 87. Any special rate on the website ends; the day's rates stay.
BEGIN;
ALTER TABLE public.rates_history DROP CONSTRAINT IF EXISTS rates_history_special_check;
ALTER TABLE public.rates_history DROP COLUMN IF EXISTS special_sell_aud, DROP COLUMN IF EXISTS special_buy_aud;
COMMIT;
NOTIFY pgrst, 'reload schema';
