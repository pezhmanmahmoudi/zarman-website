-- Photos and reels for Instagram and the Facebook page, each at its own time, without Metricool
-- (Pezhman, 1 Jan 2027). Needs migration 85. Safe to run again.
-- Installing posts nothing: a post goes out only when a row for it has been added, and a row is
-- added only after Pezhman has approved that post.
BEGIN;

CREATE TABLE IF NOT EXISTS public.planned_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  place text NOT NULL CHECK (place IN ('instagram', 'facebook')),
  kind text NOT NULL CHECK (kind IN ('photo', 'reel')),
  media_url text NOT NULL CHECK (media_url ~ '^https://[^\s]+$'), -- public: the networks fetch it themselves
  cover_url text CHECK (cover_url ~* '^https://[^\s]+\.jpe?g$'),
  caption text NOT NULL CHECK (char_length(caption) BETWEEN 1 AND 2200),
  song jsonb, -- {"title","artist"} or {"id"}, and "song_volume", "video_volume" from 1 to 100
  publish_at timestamptz NOT NULL,
  approval text NOT NULL CHECK (char_length(approval) > 0), -- his words and when he said them
  status text NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned', 'preparing', 'publishing', 'published', 'unconfirmed', 'failed', 'cancelled')),
  container_id text,
  post_id text,
  permalink text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- What the networks would refuse anyway, said at once instead of at posting time.
  CONSTRAINT planned_posts_jpeg CHECK (place <> 'instagram' OR kind <> 'photo' OR media_url ~* '\.jpe?g$'),
  CONSTRAINT planned_posts_cover CHECK (cover_url IS NULL OR (place = 'instagram' AND kind = 'reel')),
  CONSTRAINT planned_posts_song CHECK (song IS NULL OR (
    place = 'instagram' AND kind = 'reel' AND (song ? 'id' OR (song ? 'title' AND song ? 'artist'))
    AND COALESCE((song->>'song_volume')::int, 100) BETWEEN 1 AND 100
    AND COALESCE((song->>'video_volume')::int, 100) BETWEEN 1 AND 100))
);
CREATE INDEX IF NOT EXISTS planned_posts_open ON public.planned_posts (publish_at) WHERE status IN ('planned', 'preparing', 'publishing');

-- Only the website's server reads or writes them.
ALTER TABLE public.planned_posts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.planned_posts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.planned_posts TO service_role;

COMMIT;

-- Every minute the database looks whether a post has something to do, and only then calls the site.
BEGIN;
SELECT cron.schedule('planned-posts', '* * * * *', $$
  SELECT net.http_get(url := 'https://www.zarman.com.au/api/cron/planned-posts', timeout_milliseconds := 60000)
  WHERE EXISTS (
    SELECT 1 FROM public.planned_posts
    WHERE status IN ('preparing', 'publishing')
       OR (status = 'planned' AND (publish_at <= now() + interval '10 minutes' OR (song IS NOT NULL AND NOT song ? 'id')))
  )$$);
-- The schedule's own log would otherwise grow by 1,440 lines a day.
SELECT cron.schedule('cron-log-cleanup', '30 15 * * *', $$DELETE FROM cron.job_run_details WHERE end_time < now() - interval '7 days'$$);
COMMIT;

-- To stop it: SELECT cron.unschedule('planned-posts'); SELECT cron.unschedule('cron-log-cleanup');
