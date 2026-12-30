import { describe, expect, it } from 'vitest'
import { type Checkpoint, checkpointOf, resumeFrom } from '../lobby/checkpoint'
import { type RunRecord, ServerOp } from '../lobby/protocol'
import { action } from '../lobby/relay'
import { type Lobby, type Step, join, leave, newLobby, snapshotFor } from '../lobby/state'
import { PVP_MOD_ID } from '../standing/pvp_version'
import { CANCEL_VOTE_MS, LATE_CANCEL_WINDOW_MS } from './cancel'
import { settle } from './results'

const info = (name: string) => ({ displayName: name, preferredJoker: null, mods: null, pvpVersion: '1.0.0' })

let ids = 0
function act(lobby: Lobby, from: string, key: string, params: unknown = {}, now = 1000, to = 'server') {
	return action(lobby, from, { cid: key, action: key, to, params }, {
		now,
		newSeed: () => 'SEED',
		newId: () => `RUN${++ids}`,
		random: () => 0,
	})
}
const vote = (lobby: Lobby, from: string, now = 2000) => act(lobby, from, 'mpapi_cancel_vote', {}, now)
const relay = (lobby: Lobby, from: string, key: string, params: unknown = {}) =>
	act(lobby, from, key, params, 1500, '*')

function sent(step: Step, op: number): { [key: string]: unknown }[] {
	return step.out.flatMap((o) => (o.kind === 'send' && o.op === op ? [o.payload as { [key: string]: unknown }] : []))
}
const rejection = (step: Step) => sent(step, ServerOp.ACTION_REJECTED)[0]?.reason
const events = (step: Step) => sent(step, ServerOp.EVENT).map((e) => e.type)
const run = (step: Step): RunRecord | undefined => step.out.flatMap((o) => (o.kind === 'saveRun' ? [o.run] : []))[0]

const RANKED = { modId: PVP_MOD_ID, rankedMode: 'pvp_ranked_standard', gameMode: 'ranked:pvp_ranked_standard' }
const CASUAL = { modId: PVP_MOD_ID, gameMode: 'pvp_nemesis' }
const PRIVATE = { modId: PVP_MOD_ID }

function started(kind: { modId: string; rankedMode?: string; gameMode?: string }, players = ['a', 'b']): Lobby {
	let lobby = newLobby({
		...kind,
		code: 'ABC123',
		maxPlayers: 8,
		creatorId: players[0],
		allowedIds: kind.gameMode ? players : undefined,
		now: 0,
		graceMs: 10_000,
	})
	for (const id of players) lobby = join(lobby, id, `${id}-s`, info(id)).lobby
	for (const id of players.slice(1)) lobby = act(lobby, id, 'mpapi_ready', { ready: true }).lobby
	const step = act(lobby, players[0], 'mpapi_start_game')
	expect(rejection(step)).toBeUndefined()
	return step.lobby
}

describe('cancel vote', () => {
	it.each([['ranked', RANKED], ['casual', CASUAL], ['private', PRIVATE]])(
		'ends a %s game with no result once both vote',
		(_name, kind) => {
			const lobby = started(kind)
			const runId = lobby.game.started?.runId
			const first = vote(lobby, 'b', 2000)
			expect(run(first)).toBeUndefined()
			expect(sent(first, ServerOp.ACTION)[0].params).toEqual({
				playerId: 'b', count: 1, total: 2, windowMs: CANCEL_VOTE_MS,
			})
			const last = vote(first.lobby, 'a', 3000)
			expect(run(last)).toMatchObject({ runId, status: 'cancelled', placements: [], cancelled: { by: 'b', at: 2000, late: false } })
			expect(events(last)).toEqual(['game_ended'])
			expect(last.lobby.game.started).toBeNull()
			expect(last.lobby.lastRunId).toBe(runId)
		},
	)

	it('drops a vote after its window, and refuses a second one inside it', () => {
		const lobby = vote(started(RANKED), 'a', 2000).lobby
		expect(rejection(vote(lobby, 'a', 2001))).toBe('already_voted')
		const late = vote(lobby, 'b', 2000 + CANCEL_VOTE_MS)
		expect(run(late)).toBeUndefined()
		expect(sent(late, ServerOp.ACTION)[0].params).toMatchObject({ count: 1, total: 2 })
		expect(run(vote(late.lobby, 'a', 2001 + CANCEL_VOTE_MS))?.status).toBe('cancelled')
	})

	it('needs a game, and a participant', () => {
		const ended = vote(vote(started(PRIVATE), 'a').lobby, 'b').lobby
		expect(rejection(vote(ended, 'a'))).toBe('not_in_game')
		expect(rejection(vote(join(started(CASUAL), 'z', 's', info('z')).lobby, 'z'))).toBe('not_participant')
	})

	it('needs every player of a bigger game, and counts out one who left', () => {
		let lobby = started(CASUAL, ['a', 'b', 'c'])
		lobby = vote(lobby, 'a').lobby
		const two = vote(lobby, 'b')
		expect(run(two)).toBeUndefined()
		expect(run(settle(leave(two.lobby, 'c').lobby, 2500))?.status).toBe('cancelled')
	})

	it('never lets a lone player cancel', () => {
		const lobby = leave(vote(started(RANKED), 'a').lobby, 'b').lobby
		expect(run(settle(lobby, 2100))).toBeUndefined()
		expect(rejection(vote(lobby, 'a', 2200))).toBe('too_few_players')
	})

	it('is refused once a result is reported or pending, or the game is contested', () => {
		const lobby = vote(started(CASUAL), 'a').lobby
		const placements = [{ playerId: 'a', place: 1 }, { playerId: 'b', place: 2 }]
		const after = (key: string, params: unknown) => rejection(vote(act(lobby, 'a', key, params, 2000).lobby, 'b', 2001))
		expect(after('mpapi_report_result', { placements })).toBe('result_reported')
		expect(after('mpapi_set_result_pending', { pending: true })).toBe('result_pending')
		expect(after('mpapi_contest', {})).toBe('contested')
	})
})

describe('late cancels', () => {
	const resolved = { round_id: 'r', outcome: { key: 'pvp_end_pvp', params: {} } }
	const late = (used: { [userId: string]: number[] } = {}) =>
		({ ...relay(started(RANKED), 'a', 'pvp_end_pvp').lobby, lateCancels: used })
	const left = (lobby: Lobby, userId: string, now = 2000) => snapshotFor(lobby, userId, now).game.lateCancelsLeft

	it.each([['pvp_round_state', resolved], ['pvp_end_pvp', {}], ['pvp_win', { winner_id: 'a' }]])(
		'start when the referee sends %s, and each player hears what they have left, once',
		(key, params) => {
			const lobby = { ...started(RANKED), lateCancels: { b: [1000] } }
			expect(left(lobby, 'b')).toBeNull()
			const step = relay(lobby, 'a', key, params)
			expect(sent(step, ServerOp.EVENT).map((e) => [e.type, e.data])).toEqual([
				['cancel_late', { left: 2 }],
				['cancel_late', { left: 1 }],
			])
			expect(left(step.lobby, 'b')).toBe(1)
			expect(events(relay(step.lobby, 'a', key, params))).toEqual([])
		},
	)

	it('do not start while a round is still running, or on a guest\'s word', () => {
		const lobby = started(RANKED)
		expect(relay(lobby, 'a', 'pvp_round_state', { round_id: 'r' }).lobby.game.cancelLate).toBeUndefined()
		expect(relay(lobby, 'b', 'pvp_end_pvp').lobby.game.cancelLate).toBeUndefined()
	})

	it('use up one of each player', () => {
		const step = vote(vote(late(), 'a').lobby, 'b', 3000)
		const runId = run(step)?.runId
		expect(run(step)?.cancelled).toEqual({ by: 'a', at: 2000, late: true })
		expect(step.out).toContainEqual({ kind: 'lateCancel', userIds: ['a', 'b'], runId, at: 3000 })
		expect(step.lobby.lateCancels).toEqual({ a: [3000], b: [3000] })
	})

	it('leave an early or casual cancel free', () => {
		for (const lobby of [started(RANKED), relay(started(CASUAL), 'a', 'pvp_end_pvp').lobby]) {
			const step = vote(vote(lobby, 'a').lobby, 'b')
			expect(run(step)?.cancelled?.late).toBe(false)
			expect(step.out.some((o) => o.kind === 'lateCancel')).toBe(false)
		}
	})

	it('are refused to a player with none left, and to whoever plays them', () => {
		const lobby = late({ b: [1000, 1100] })
		expect(rejection(vote(lobby, 'b'))).toBe('no_late_cancels')
		expect(rejection(vote(lobby, 'a'))).toBe('other_no_late_cancels')
	})

	it('do not go through on a vote cast before the cutoff, once a player has none left', () => {
		const voted = vote({ ...started(RANKED), lateCancels: { a: [1000, 1100] } }, 'a', 1400).lobby
		const lobby = relay(voted, 'a', 'pvp_end_pvp').lobby
		expect(rejection(vote(lobby, 'b'))).toBe('other_no_late_cancels')
	})

	it('come back a week later', () => {
		const lobby = late({ b: [1000, 1100] })
		expect(left(lobby, 'b', 1000 + LATE_CANCEL_WINDOW_MS)).toBe(1)
		expect(rejection(vote(lobby, 'b', 1000 + LATE_CANCEL_WINDOW_MS))).toBeUndefined()
	})

	it('survive a checkpoint, and a restarted game is early again', () => {
		const lobby = late({ b: [4000] })
		expect(left(resumeFrom(checkpointOf(lobby, 5000) as Checkpoint, 9000), 'b', 9000)).toBe(1)
		expect(left(act(lobby, 'a', 'mpapi_restart_game').lobby, 'b')).toBeNull()
	})

	it("are all another mod's ranked game has, whose blinds the server can't see", () => {
		expect(left(started({ ...RANKED, modId: 'MultiplayerSPDRN' }), 'a')).toBe(2)
	})
})

it.each([['ranked', RANKED], ['casual', CASUAL]])("does not let the host abandon a %s game alone", (_name, kind) => {
	const step = act(started(kind), 'a', 'mpapi_abandon_game')
	expect(rejection(step)).toBe('matchmade')
	expect(step.lobby.game.started).not.toBeNull()
})
