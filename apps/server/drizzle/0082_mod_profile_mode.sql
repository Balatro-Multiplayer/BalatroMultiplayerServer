-- A preset says whether profiles made from it start as Custom (Casual) or Ranked;
-- the launcher uses it as the new-profile default. New presets default to custom.
CREATE TYPE "mod_profile_mode" AS ENUM ('custom', 'ranked');
ALTER TABLE "mod_profiles" ADD COLUMN "mode" "mod_profile_mode" NOT NULL DEFAULT 'custom';
-- Every preset that exists today predates this column and is a Ranked preset.
UPDATE "mod_profiles" SET "mode" = 'ranked';
