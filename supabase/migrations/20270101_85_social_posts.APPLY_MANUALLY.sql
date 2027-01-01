-- Automatic posts (Pezhman, 1 Jan 2027): the date sticker in the Telegram channel every morning,
-- the day's rates on Telegram and as Instagram and Facebook stories when he saves them, and
-- special rates on a button. Safe to run again.
-- Install BEFORE turning anything on in admin Settings > Social posts.
-- Installing posts nothing: every switch starts off.
BEGIN;

CREATE TABLE IF NOT EXISTS public.channel_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  sticker_enabled boolean NOT NULL DEFAULT false,
  rates_enabled boolean NOT NULL DEFAULT false, -- in the Telegram channel
  stories_enabled boolean NOT NULL DEFAULT false, -- on Instagram and Facebook
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.channel_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.channel_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_date date NOT NULL, -- Sydney date
  place text NOT NULL CHECK (place IN ('telegram', 'instagram', 'facebook')),
  kind text NOT NULL CHECK (kind IN ('sticker', 'rate', 'special')),
  status text NOT NULL CHECK (status IN ('pending', 'sending', 'sent', 'removed')),
  message_id text, -- as the place itself names it
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- One sticker and one rate post a day in each place, whoever asks and however often.
CREATE UNIQUE INDEX IF NOT EXISTS channel_posts_once_a_day
  ON public.channel_posts (post_date, place, kind) WHERE kind IN ('sticker', 'rate');

-- Only the website's server reads or writes these.
ALTER TABLE public.channel_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channel_posts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.channel_settings, public.channel_posts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.channel_settings, public.channel_posts TO service_role;

COMMIT;

-- The morning call, at 9:00 Sydney sharp in both seasons: 22:00 UTC during daylight saving,
-- 23:00 UTC otherwise. The website itself checks that it is 9 in Sydney and posts once a day,
-- so the other call of the day does nothing. (Vercel's own cron may be up to an hour late.)
BEGIN;
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
GRANT USAGE ON SCHEMA cron TO postgres;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA cron TO postgres;
SELECT cron.schedule('telegram-channel-morning', '0 22,23 * * *',
  $$SELECT net.http_get(url := 'https://www.zarman.com.au/api/cron/telegram-channel', timeout_milliseconds := 60000)$$);
COMMIT;

-- To stop it: SELECT cron.unschedule('telegram-channel-morning');
