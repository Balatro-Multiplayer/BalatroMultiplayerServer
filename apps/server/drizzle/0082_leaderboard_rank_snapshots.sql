-- Each player's place on each board, once a day, for the Leaderboards page's "Last week" column. Kept 30 days.
CREATE TABLE IF NOT EXISTS "leaderboard_rank_snapshots" (
	"season" integer NOT NULL,
	"mod_id" varchar(128) NOT NULL,
	"game_mode" varchar(128) NOT NULL,
	"taken_on" date NOT NULL,
	"player_id" uuid NOT NULL,
	"rank" integer NOT NULL,
	CONSTRAINT "leaderboard_rank_snapshots_season_mod_id_game_mode_taken_on_player_id_pk" PRIMARY KEY("season","mod_id","game_mode","taken_on","player_id")
);
