import { describe, expect, it } from 'vitest'
import { type Checkpoint, checkpointOf, resumeFrom } from '../lobby/checkpoint'
import { type RunRecord, ServerOp } from '../lobby/protocol'
import { action } from '../lobby/relay'
import { type Lobby, type Step, join, leave, newLobby, snapshotFor } from '../lobby/state'
import { PVP_MOD_ID } from '../standing/pvp_version'
import { CANCEL_VOTE_MS } from './cancel'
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
			expect(run(last)).toMatchObject({ runId, status: 'cancelled', placements: [], cancelled: { by: 'b', at: 2000 } })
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

describe('the ranked cutoff', () => {
	const resolved = { round_id: 'r', outcome: { key: 'pvp_end_pvp', params: {} } }

	it.each([['pvp_round_state', resolved], ['pvp_end_pvp', {}], ['pvp_win', { winner_id: 'a' }]])(
		'closes when the referee sends %s, once, and tells everyone',
		(key, params) => {
			const voted = vote(started(RANKED), 'b', 1400).lobby
			expect(snapshotFor(voted, 'a').game.cancelClosed).toBe(false)
			const closed = relay(voted, 'a', key, params)
			expect(events(closed)).toEqual(['cancel_closed'])
			expect(snapshotFor(closed.lobby, 'a').game.cancelClosed).toBe(true)
			expect(rejection(vote(closed.lobby, 'a'))).toBe('cancel_closed')
			expect(events(relay(closed.lobby, 'a', key, params))).toEqual([])
		},
	)

	it('stays open while a round is still running, and ignores a guest', () => {
		const lobby = started(RANKED)
		expect(relay(lobby, 'a', 'pvp_round_state', { round_id: 'r' }).lobby.game.cancelClosed).toBeUndefined()
		expect(relay(lobby, 'b', 'pvp_end_pvp').lobby.game.cancelClosed).toBeUndefined()
	})

	it('does not apply to a casual game', () => {
		const lobby = relay(started(CASUAL), 'a', 'pvp_end_pvp').lobby
		expect(run(vote(vote(lobby, 'a').lobby, 'b'))?.status).toBe('cancelled')
	})

	it('survives a checkpoint and opens again on a restart', () => {
		const closed = relay(started(RANKED), 'a', 'pvp_end_pvp').lobby
		expect(resumeFrom(checkpointOf(closed, 5000) as Checkpoint, 9000).game.cancelClosed).toBe(true)
		const again = act(closed, 'a', 'mpapi_restart_game').lobby
		expect(snapshotFor(again, 'a').game.cancelClosed).toBe(false)
	})

	it("refuses another mod's ranked game, whose cutoff the server can't see", () => {
		expect(rejection(vote(started({ ...RANKED, modId: 'MultiplayerSPDRN' }), 'a'))).toBe('cancel_closed')
	})
})

it.each([['ranked', RANKED], ['casual', CASUAL]])("does not let the host abandon a %s game alone", (_name, kind) => {
	const step = act(started(kind), 'a', 'mpapi_abandon_game')
	expect(rejection(step)).toBe('matchmade')
	expect(step.lobby.game.started).not.toBeNull()
})
