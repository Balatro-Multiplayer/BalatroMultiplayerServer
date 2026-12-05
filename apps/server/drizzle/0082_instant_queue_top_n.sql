-- An instant queue floor can be the top N players of the leaderboard instead of a rating.
ALTER TABLE "instant_queue_ranges" ADD COLUMN IF NOT EXISTS "floor_top_n" integer;
