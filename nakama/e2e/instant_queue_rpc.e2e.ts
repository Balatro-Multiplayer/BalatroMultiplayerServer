// The instant queue the way production runs it: the website keys a queue's
// range by its rating board ('MultiplayerPvP:ranked:pvp_ranked_expanded'), and
// the mod asks the queue_ranges RPC for it with the bare board name and builds
// its tickets from the answer. instant_queue.e2e.ts hands the ranges to the
// ticket builder directly, so it cannot see a mismatch between the two names.
//
// Floor 1000 and ceiling 400, both at 1.5x, as set on the live site.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PASS_MS, TestClient, adminRpc, sleep, testName } from './client'
import { MOD_ID, MODE, type Ranges, instantOpenAt, rankedTicket, rankedWindow } from './window'

const RANGES: Ranges = { floor: 1000, ceiling: 400, floorMultiplier: 1.5, ceilingMultiplier: 1.5 }
const BOARD_KEY = `${MOD_ID}:ranked:${MODE}`

let clients: TestClient[] = []

async function player(label: string, rating: number) {
	const c = await new TestClient(testName(label)).connect()
	await c.setRating(rating)
	clients.push(c)
	return { c, rating }
}
type Player = Awaited<ReturnType<typeof player>>

// What the mod does when it starts a ranked search: the range of the queue
// from the RPC, then the ticket built from it.
async function enter(p: Player, mode = MODE) {
	const ranges = await p.c.rpc('queue_ranges', { modId: MOD_ID, mode })
	await p.c.queue(rankedTicket(p.rating, 0, ranges))
	return ranges
}
const idsOf = (...ps: Player[]) => ps.map((p) => p.c.userId).sort()
const matched = (p: Player) => p.c.matched.length > 0

beforeAll(async () => {
	await adminRpc('admin_ping', {}).catch((e) => {
		throw new Error(`No Nakama to test against. Start it: docker compose -f nakama/e2e/compose.e2e.yml up -d --wait (${e.message})`)
	})
})

beforeEach(async () => {
	await adminRpc('admin_config_set', { season: 1, instantQueue: { [BOARD_KEY]: RANGES } })
})

afterEach(() => {
	for (const c of clients) c.close()
	clients = []
})

describe('a range keyed by the rating board', () => {
	it('queue_ranges answers the bare board name and the prefixed one', async () => {
		const p = await player('RpcA', 1500)
		expect(await p.c.rpc('queue_ranges', { modId: MOD_ID, mode: MODE })).toEqual(RANGES)
		expect(await p.c.rpc('queue_ranges', { modId: MOD_ID, mode: `ranked:${MODE}` })).toEqual(RANGES)
		expect((await p.c.rpc('queue_ranges', { modId: MOD_ID, mode: 'pvp_ranked_smallworld' })).floor).toBeNull()
	})

	it('upper range: 1620 and 1219 match at once', async () => {
		const [a, b] = [await player('Hi1620', 1620), await player('Hi1219', 1219)]
		expect((await enter(a)).floor).toBe(1000)
		await enter(b)
		expect(await a.c.waitMatched(15_000)).toEqual(idsOf(a, b))
		expect(await b.c.waitMatched(1000)).toEqual(idsOf(a, b))
	})

	it('upper range: the far ends, 3000 and 1001, match at once', async () => {
		const [a, b] = [await player('Hi3000', 3000), await player('Hi1001', 1001)]
		await enter(a)
		await enter(b)
		expect(await a.c.waitMatched(15_000)).toEqual(idsOf(a, b))
	})

	it('lower range: 399 and 1 match at once', async () => {
		const [a, b] = [await player('Lo399', 399), await player('Lo1', 1)]
		await enter(a)
		await enter(b)
		expect(await a.c.waitMatched(15_000)).toEqual(idsOf(a, b))
	})

	it('the ranges do not mix: 1620 and 300 stay apart', async () => {
		const [hi, lo] = [await player('MixHi', 1620), await player('MixLo', 300)]
		await enter(hi)
		await enter(lo)
		await sleep(PASS_MS * 2)
		expect([matched(hi), matched(lo)]).toEqual([false, false])
	})

	it('a player between the ranges (700) does not match one in the upper range', async () => {
		const [hi, mid] = [await player('MidHi', 1620), await player('Mid700', 700)]
		await enter(hi)
		await enter(mid)
		await sleep(PASS_MS * 2)
		expect([matched(hi), matched(mid)]).toEqual([false, false])
	})
})

// The mod's requeue step for everyone still waiting (their ticket swapped for
// the window of their wait so far), then a matchmaker pass. Ranges are the
// ones the RPC gave when each player queued.
async function advance(waiting: Player[], wait: number, ranges: Ranges) {
	for (const p of waiting) await p.c.requeue(rankedTicket(p.rating, wait, ranges))
	await sleep(PASS_MS)
}
const inWindow = (rating: number, w: { lo: number | null; hi: number | null }) =>
	(w.lo === null || rating >= Math.floor(w.lo)) && (w.hi === null || rating <= Math.ceil(w.hi))
const canMatch = (a: Player, b: Player, wait: number, r: Ranges) =>
	inWindow(b.rating, rankedWindow(a.rating, wait, r)) || inWindow(a.rating, rankedWindow(b.rating, wait, r))

describe('a player in the range, and two players outside it', () => {
	it('the two outside players (800, 850) match each other; 1620 keeps waiting until another in the range comes', async () => {
		const x = await player('WaitX', 1620)
		await enter(x)
		const [a, b] = [await player('OutA', 800), await player('OutB', 850)]
		await enter(a)
		await enter(b)
		expect(await a.c.waitMatched(15_000)).toEqual(idsOf(a, b))
		expect(matched(x)).toBe(false)
		const y = await player('WaitY', 1219)
		await enter(y)
		expect(await x.c.waitMatched(15_000)).toEqual(idsOf(x, y))
	})
})

describe('a player in the range waits for one below it', () => {
	// X 1300 is 300 above the floor, L 900 is 100 below it and 400 below X.
	// L's window reaches X at 150s (150 + 50 every 30s). X's range opens at
	// 135s (the 300 to the floor takes 90s, times 1.5) and then grows below
	// the floor, taking L in at 165s. So the first match is at 150s.
	it('the lower player takes the upper one in only once their window grows to reach them', async () => {
		const x = await player('GrowX', 1300)
		const l = await player('GrowL', 900)
		const ranges = await enter(x)
		await enter(l)
		await sleep(PASS_MS)
		expect(instantOpenAt(1300, ranges)).toBe(135)
		let firstMatch: number | null = null
		for (let wait = 0; wait <= 240 && firstMatch === null; wait += 30) {
			if (wait > 0) await advance([x, l], wait, ranges)
			const actual = matched(x) && matched(l)
			expect(actual, `at ${wait}s`).toBe(canMatch(x, l, wait, ranges))
			if (actual) firstMatch = wait
		}
		expect(firstMatch).toBe(150)
		expect(await x.c.waitMatched(1000)).toEqual(idsOf(x, l))
	})
})

describe('a third player queues between them, closer to the lower player', () => {
	it('the lower player (900) and the third (950) match; the upper player (1300) keeps waiting', async () => {
		const x = await player('TriX', 1300)
		const l = await player('TriL', 900)
		const ranges = await enter(x)
		await enter(l)
		await sleep(PASS_MS)
		for (const wait of [30, 60, 90, 120]) {
			await advance([x, l], wait, ranges)
			expect([matched(x), matched(l)], `at ${wait}s`).toEqual([false, false])
		}
		// 950 is outside the range (floor 1000): 50 above L, 350 below X.
		const m = await player('TriM', 950)
		await enter(m)
		expect(canMatch(m, l, 0, ranges)).toBe(true)
		expect(canMatch(m, x, 0, ranges)).toBe(false)
		expect(await l.c.waitMatched(15_000)).toEqual(idsOf(l, m))
		expect(matched(x)).toBe(false)
		// Alone, X stays unmatched however long they wait.
		for (const wait of [150, 210, 270]) {
			await advance([x], wait, ranges)
			expect(matched(x), `at ${wait}s`).toBe(false)
		}
	})
})
