import { beforeEach, describe, expect, it, vi } from 'vitest'
import { takeRankSnapshot } from '../../features/stats/rank-snapshot.job.js'
import { getCurrentSeason } from '../../infrastructure/gateways/rating.gateway.js'
import { snapshotRanks } from '../../infrastructure/gateways/stats.gateway.js'

vi.mock('../../infrastructure/gateways/rating.gateway.js', () => ({
	getCurrentSeason: vi.fn(),
}))
vi.mock('../../infrastructure/gateways/stats.gateway.js', () => ({
	snapshotRanks: vi.fn(),
}))

const season = {
	id: 2,
	name: 'Season 1',
	startedAt: new Date('2026-10-28T00:00:00Z'),
	endsAt: new Date('2027-01-28T00:00:00Z'),
}

beforeEach(() => {
	vi.mocked(getCurrentSeason).mockResolvedValue(season)
	vi.mocked(snapshotRanks).mockResolvedValue(120)
})

describe('takeRankSnapshot', () => {
	it("writes the current season's ranks under the UTC day", async () => {
		// 23:30 in UTC-5 is already the next day in UTC.
		const written = await takeRankSnapshot(new Date('2026-12-03T04:30:00Z'))

		expect(written).toBe(120)
		expect(snapshotRanks).toHaveBeenCalledWith(2, '2026-12-03')
	})

	it('writes nothing between seasons', async () => {
		vi.mocked(getCurrentSeason).mockResolvedValue(undefined)

		expect(await takeRankSnapshot()).toBe(0)
		expect(snapshotRanks).not.toHaveBeenCalled()
	})
})
