import { getCurrentSeason } from '../../infrastructure/gateways/rating.gateway.js'
import { snapshotRanks } from '../../infrastructure/gateways/stats.gateway.js'

// Once a day, every board's ranks go into leaderboard_rank_snapshots, so the
// Leaderboards page can show how many places a player moved in a week. The
// check runs hourly; the first run of each UTC day writes that day's ranks.

export const RANK_SNAPSHOT_CHECK_INTERVAL_MS = 60 * 60 * 1000

export async function takeRankSnapshot(now = new Date()): Promise<number> {
	const season = await getCurrentSeason()
	if (!season) return 0
	return snapshotRanks(season.id, now.toISOString().slice(0, 10))
}

export function startRankSnapshotJob(): () => void {
	const check = () =>
		void takeRankSnapshot().catch((err) =>
			console.error('[stats] rank snapshot failed:', err),
		)
	check()
	const timer = setInterval(check, RANK_SNAPSHOT_CHECK_INTERVAL_MS)
	timer.unref()
	return () => clearInterval(timer)
}
