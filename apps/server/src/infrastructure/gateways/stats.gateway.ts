import { sql } from 'drizzle-orm'
import type { IStatsRepository } from '../../contracts/IStatsSources.js'
import { PLACEMENT_GAMES } from '../../features/ratings/elo.js'
import { db } from '../db/index.js'
import { effectiveRating } from '../../features/ratings/effective-rating.js'
import { shownNameOf } from '../../shared/players/shown-name.js'
import { matchmakingMatches, players } from '../db/schema.js'
import { usernameBannedSql } from './ban.gateway.js'
import { getCurrentSeason } from './rating.gateway.js'

export interface LeaderboardQuery {
	modId: string
	gameMode: string
	seasonId: number
	/** A name search; matches the player's own names, never a Ban name. */
	term: string | null
	/** Lists only players with at least this many games; ranks stay the board's. */
	minGames: number
}

export interface LeaderboardRow {
	rank: number
	playerId: string
	/** What every player sees: the Ban name while a username ban is in force. */
	displayName: string
	rating: number
	wins: number
	losses: number
	gamesPlayed: number
	seasonBest: unknown
	seasonBestText: string | null
	/** The player's rank in the snapshot asked for; null if they weren't on the board then. */
	rankLastWeek: number | null
}

/** The board's order: the list and the snapshots rank the same way. */
const boardOrder = sql`${effectiveRating} DESC, r.wins DESC, r.player_id ASC`

/** How many players the board lists for the query. */
export async function countLeaderboard(q: LeaderboardQuery): Promise<number> {
	const res = await db.execute(sql`
		SELECT count(*)::int AS total
		FROM matchmaking_ratings r
		JOIN players p ON p.id = r.player_id
		WHERE r.mod_id = ${q.modId} AND r.game_mode = ${q.gameMode} AND r.season = ${q.seasonId}
		  AND r.games_played >= ${Math.max(PLACEMENT_GAMES, q.minGames)}
		  ${q.term ? sql`AND NOT ${usernameBannedSql} AND (p.steam_name ILIKE ${q.term} OR p.discord_username ILIKE ${q.term})` : sql``}
	`)
	return Number((res.rows[0] as { total: number } | undefined)?.total ?? 0)
}

/**
 * One page of the board. Rank is a window over the whole board, so a search
 * or a games filter keeps each player's true global rank. The shown name comes
 * from `shownNameOf`, the one place that decides it. With `snapshotOn`, each
 * row also carries the player's rank in that day's snapshot.
 */
export async function leaderboardPage(
	q: LeaderboardQuery,
	pageSize: number,
	offset: number,
	snapshotOn: string | null = null,
): Promise<LeaderboardRow[]> {
	const filters = [
		q.term
			? sql`NOT ranked.username_banned AND (ranked.steam_name ILIKE ${q.term} OR ranked.discord_username ILIKE ${q.term})`
			: null,
		q.minGames > PLACEMENT_GAMES
			? sql`ranked.games_played >= ${q.minGames}`
			: null,
	].filter((f) => f !== null)
	const res = await db.execute(sql`
		SELECT ranked.rank, ranked.player_id, ranked.steam_name, ranked.discord_username, ranked.use_discord_name,
		       ranked.nakama_user_id, ranked.username_banned, ranked.rating, ranked.wins, ranked.losses,
		       ranked.games_played, ranked.season_best, ranked.season_best_text,
		       ${snapshotOn ? sql`s.rank` : sql`NULL`} AS rank_last_week
		FROM (
			SELECT
				r.player_id,
				p.steam_name, p.discord_username, p.use_discord_name, p.nakama_user_id,
				${usernameBannedSql} AS username_banned,
				${effectiveRating} AS rating, r.wins, r.losses, r.games_played, r.season_best, r.season_best_text,
				ROW_NUMBER() OVER (ORDER BY ${boardOrder}) AS rank
			FROM matchmaking_ratings r
			JOIN players p ON p.id = r.player_id
			WHERE r.mod_id = ${q.modId} AND r.game_mode = ${q.gameMode} AND r.season = ${q.seasonId}
			  AND r.games_played >= ${PLACEMENT_GAMES}
		) ranked
		${
			snapshotOn
				? sql`LEFT JOIN leaderboard_rank_snapshots s
					ON s.season = ${q.seasonId} AND s.mod_id = ${q.modId} AND s.game_mode = ${q.gameMode}
					AND s.taken_on = ${snapshotOn}::date AND s.player_id = ranked.player_id`
				: sql``
		}
		${filters.length > 0 ? sql`WHERE ${sql.join(filters, sql` AND `)}` : sql``}
		ORDER BY ranked.rank
		LIMIT ${pageSize} OFFSET ${offset}
	`)
	return res.rows.map((row) => {
		const r = row as Record<string, unknown>
		return {
			rank: Number(r.rank),
			playerId: r.player_id as string,
			displayName: shownNameOf(
				{
					id: r.player_id as string,
					nakamaUserId: (r.nakama_user_id as string | null) ?? null,
					steamName: r.steam_name as string,
					discordUsername: (r.discord_username as string | null) ?? null,
					useDiscordName: Boolean(r.use_discord_name),
				},
				Boolean(r.username_banned),
			),
			rating: Number(r.rating),
			wins: Number(r.wins),
			losses: Number(r.losses),
			gamesPlayed: Number(r.games_played),
			seasonBest: r.season_best,
			seasonBestText: (r.season_best_text as string | null) ?? null,
			rankLastWeek: r.rank_last_week == null ? null : Number(r.rank_last_week),
		}
	})
}

/** How long rank snapshots are kept. */
export const RANK_SNAPSHOT_KEEP_DAYS = 30

/**
 * Writes the day's rank on every board of the season, once: a later call for
 * the same day writes nothing. Drops snapshots past the keep time. Answers how
 * many ranks it wrote.
 */
export async function snapshotRanks(
	seasonId: number,
	takenOn: string,
): Promise<number> {
	const res = await db.execute(sql`
		INSERT INTO leaderboard_rank_snapshots (season, mod_id, game_mode, taken_on, player_id, rank)
		SELECT r.season, r.mod_id, r.game_mode, ${takenOn}::date, r.player_id,
			ROW_NUMBER() OVER (PARTITION BY r.mod_id, r.game_mode ORDER BY ${boardOrder})
		FROM matchmaking_ratings r
		JOIN players p ON p.id = r.player_id
		WHERE r.season = ${seasonId} AND r.games_played >= ${PLACEMENT_GAMES}
		  AND NOT EXISTS (
			SELECT 1 FROM leaderboard_rank_snapshots s WHERE s.season = ${seasonId} AND s.taken_on = ${takenOn}::date
		  )
		ON CONFLICT DO NOTHING
	`)
	await db.execute(sql`
		DELETE FROM leaderboard_rank_snapshots
		WHERE taken_on < ${takenOn}::date - ${RANK_SNAPSHOT_KEEP_DAYS}::int
	`)
	return res.rowCount ?? 0
}

/**
 * The day of the board's snapshot to measure "Last week" against: the latest
 * one taken 7 to 14 days ago. Null on a season that has ended, or before the
 * board has one that old.
 */
export async function lastWeekSnapshotOn(
	q: Pick<LeaderboardQuery, 'modId' | 'gameMode' | 'seasonId'>,
): Promise<string | null> {
	const res = await db.execute(sql`
		SELECT max(s.taken_on)::text AS taken_on
		FROM leaderboard_rank_snapshots s
		JOIN seasons ON seasons.id = s.season AND seasons.ended_at IS NULL
		WHERE s.season = ${q.seasonId} AND s.mod_id = ${q.modId} AND s.game_mode = ${q.gameMode}
		  AND s.taken_on BETWEEN (now() AT TIME ZONE 'UTC')::date - 14 AND (now() AT TIME ZONE 'UTC')::date - 7
	`)
	return (
		(res.rows[0] as { taken_on: string | null } | undefined)?.taken_on ?? null
	)
}

export const statsRepository: IStatsRepository = {
	async countTotals() {
		const [matchRow, playerRow] = await Promise.all([
			db.select({ total: sql<number>`count(*)::int` }).from(matchmakingMatches),
			db.select({ total: sql<number>`count(*)::int` }).from(players),
		])
		return {
			matches: matchRow[0]?.total ?? 0,
			players: playerRow[0]?.total ?? 0,
		}
	},
	// Same rows as the leaderboard list: a player row and the placement games.
	async countBoardEntries() {
		const season = await getCurrentSeason()
		if (!season) return { season: null, boards: [] }
		const res = await db.execute(sql`
			SELECT r.mod_id, r.game_mode, count(*)::int AS entries
			FROM matchmaking_ratings r
			JOIN players p ON p.id = r.player_id
			WHERE r.season = ${season.id} AND r.games_played >= ${PLACEMENT_GAMES}
			GROUP BY r.mod_id, r.game_mode
		`)
		return {
			season: season.id,
			boards: res.rows.map((row) => {
				const r = row as { mod_id: string; game_mode: string; entries: number }
				return {
					modId: r.mod_id,
					gameMode: r.game_mode,
					entries: Number(r.entries),
				}
			}),
		}
	},
}
