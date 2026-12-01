-- Work it out (2026-11-30). Additive only; already applied to prod.
--
-- A Work it out thread is a card_threads row with card_slug = 'work-out'.
-- wrong_models: mistaken beliefs he held on the way, one sentence each.
-- learned:      what he would say he learned, in his phrasing (written at close).
-- closed_at:    set when the thread was written up; null = still open.
alter table public.card_threads add column if not exists wrong_models jsonb;
alter table public.card_threads add column if not exists learned jsonb;
alter table public.card_threads add column if not exists closed_at timestamptz;
