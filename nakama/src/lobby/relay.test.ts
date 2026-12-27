import { describe, expect, it } from 'vitest'
import { SEED_LENGTH, makeSeed } from '../actions/registry'
import { ServerOp } from './protocol'
import { BURST, MAX_PARAMS_BYTES, type RelayStep, action } from './relay'
import {
	type Lobby,
	type Outbound,
	type Step,
	disconnect,
	join,
	joinRejection,
	kick,
	labelOf,
	leave,
	newLobby,
	setMetadata,
	snapshotFor,
} from './state'

const info = (name: string) => ({
	displayName: name,
	preferredJoker: null,
	mods: null,
})

function lobbyWith(...ids: string[]): Lobby {
	let lobby = newLobby({
		code: 'ABC123',
		modId: 'MultiplayerSPDRN',
		maxPlayers: 4,
		creatorId: ids[0],
		now: 0,
		graceMs: 10_000,
	})
	for (const id of ids) lobby = join(lobby, id, `${id}-s1`, info(id)).lobby
	return lobby
}

const ctx = { now: 1000, newSeed: () => 'SEED1234', newId: () => 'RUN1', random: () => 0 }

function send(lobby: Lobby, from: string, data: { [key: string]: unknown }) {
	return action(lobby, from, data, ctx)
}

type Send = Extract<Outbound, { kind: 'send' }>
function sends(step: Step, op: number): Send[] {
	return step.out.filter((o): o is Send => o.kind === 'send' && o.op === op)
}
function delivered(step: Step) {
	return sends(step, ServerOp.ACTION)
}
function rejection(step: Step): string | undefined {
	const r = sends(step, ServerOp.ACTION_REJECTED)[0]
	return r && (r.payload as { reason: string }).reason
}

describe('relayed actions', () => {
	it('broadcasts to everyone, the sender included', () => {
		const step = send(lobbyWith('a', 'b', 'c'), 'a', {
			cid: 'c1',
			action: 'spdrn_player_ready',
			to: '*',
			params: { ready: true },
		})
		const [msg] = delivered(step)
		expect(msg.to).toEqual(['a', 'b', 'c'])
		expect(msg.payload).toEqual({
			cid: 'c1',
			action: 'spdrn_player_ready',
			from: 'a',
			to: '*',
			params: { ready: true },
		})
	})

	it('sends a directed action to its target only', () => {
		const step = send(lobbyWith('a', 'b', 'c'), 'a', {
			cid: 'c1',
			action: 'pvp_trap_plant',
			to: 'c',
			params: {},
		})
		expect(delivered(step)[0].to).toEqual(['c'])
	})

	it('stamps the real sender over a forged from', () => {
		const step = send(lobbyWith('a', 'b'), 'b', {
			cid: 'c1',
			action: 'spdrn_player_won',
			from: 'a',
			to: '*',
			// Its own win: spdrn_player_won is self-or-host (sender_guard.ts).
			params: { player_id: 'b' },
		})
		expect((delivered(step)[0].payload as { from: string }).from).toBe('b')
	})

	it('passes responseTo through', () => {
		const step = send(lobbyWith('a', 'b'), 'b', {
			cid: 'c2',
			action: 'spdrn_location',
			to: 'a',
			params: { x: 1 },
			responseTo: 'c1',
		})
		expect(delivered(step)[0].payload).toMatchObject({ responseTo: 'c1' })
	})

	it('relays mpapi_ keys that are not authoritative', () => {
		const step = send(lobbyWith('a', 'b'), 'a', {
			cid: 'c1',
			action: 'mpapi_sync',
			to: '*',
			params: { obj: 'j_x', kind: 'sync' },
		})
		expect(delivered(step)).toHaveLength(1)
	})

	it('rejects an unknown target, a bad key and oversized params', () => {
		const lobby = lobbyWith('a', 'b')
		expect(
			rejection(send(lobby, 'a', { cid: 'c', action: 'x', to: 'z', params: {} })),
		).toBe('unknown_target')
		expect(
			rejection(
				send(lobby, 'a', { cid: 'c', action: 'Bad Key', to: '*', params: {} }),
			),
		).toBe('bad_action')
		expect(
			rejection(
				send(lobby, 'a', {
					cid: 'c',
					action: 'x',
					to: '*',
					params: { blob: 'x'.repeat(MAX_PARAMS_BYTES) },
				}),
			),
		).toBe('too_large')
	})

	it('ignores senders who are not in the lobby, but names the drop for the log', () => {
		const step = send(lobbyWith('a', 'b'), 'z', {
			cid: 'c',
			action: 'x',
			to: '*',
			params: {},
		})
		expect(step.out).toEqual([])
		expect((step as RelayStep).refused).toEqual({ key: 'x', reason: 'no_seat' })
	})

	it('rate-limits a flooding sender', () => {
		let lobby = lobbyWith('a', 'b')
		let last: Step | null = null
		for (let i = 0; i <= BURST; i++) {
			last = send(lobby, 'a', { cid: `c${i}`, action: 'x', to: '*', params: {} })
			lobby = last.lobby
		}
		expect(rejection(last as Step)).toBe('rate_limited')
		expect((last as RelayStep).refused).toEqual({ key: 'x', reason: 'rate_limited' })
		// Refills with time.
		const later = action(
			lobby,
			'a',
			{ cid: 'late', action: 'x', to: '*', params: {} },
			{ ...ctx, now: ctx.now + 1000 },
		)
		expect(delivered(later)).toHaveLength(1)
	})
})

describe('authoritative actions', () => {
	const ready = (lobby: Lobby, from: string, value: boolean) =>
		send(lobby, from, {
			cid: `r-${from}`,
			action: 'mpapi_ready',
			to: 'server',
			params: { ready: value },
		})
	const start = (lobby: Lobby, from: string, params: unknown = {}) =>
		send(lobby, from, { cid: 's1', action: 'mpapi_start_game', to: 'server', params })

	it('binds readiness and start to the server revision across resets and host transfer', () => {
		const vote = (lobby: Lobby, from: string, readyRevision: number, ready = true) =>
			send(lobby, from, {
				cid: 'r', action: 'mpapi_ready', to: 'server', params: { ready, readyRevision },
			})
		let lobby = ready(lobbyWith('a', 'b', 'c'), 'b', true).lobby
		lobby = ready(lobby, 'c', true).lobby
		lobby = setMetadata(lobby, 'a', { readyRevision: 99 }).lobby
		expect(lobby.game.ready).toEqual({ b: true, c: true })
		expect(setMetadata(lobby, 'b', {}, { resetReady: true }).lobby).toBe(lobby)

		const reset = setMetadata(lobby, 'a', { mode: 'teams' }, { resetReady: true, writeId: 4 })
		expect(reset.out).toHaveLength(1)
		expect(reset.out[0]).toMatchObject({
			op: ServerOp.EVENT,
			payload: { type: 'metadata_changed', data: { mode: 'teams' }, readyRevision: 1, writeId: 4 },
		})
		lobby = reset.lobby
		expect(snapshotFor(lobby, 'b')).toMatchObject({
			serverFeatures: { metadata_ready: 1 }, readyRevision: 1, game: { ready: {} },
		})
		expect(lobby.game.ready).toEqual({})
		expect(rejection(ready(lobby, 'b', true))).toBe('stale_ready_revision')
		expect(rejection(vote(lobby, 'b', 0))).toBe('stale_ready_revision')
		expect(rejection(start(lobby, 'a', { readyRevision: 1 }))).toBe('not_all_ready')

		lobby = vote(lobby, 'c', 1).lobby
		lobby = setMetadata(lobby, 'a', { cosmetic: true }).lobby
		expect(lobby.game.ready).toEqual({ c: true })
		lobby = setMetadata(lobby, 'a', { mode: 'duel' }, { resetReady: true }).lobby
		expect(lobby.game.ready).toEqual({})
		lobby = leave(lobby, 'a').lobby
		expect(snapshotFor(lobby, 'b')).toMatchObject({ hostId: 'b', readyRevision: 2 })
		expect(rejection(vote(lobby, 'c', 1))).toBe('stale_ready_revision')
		lobby = vote(lobby, 'c', 2).lobby
		expect(rejection(vote(lobby, 'c', 1, false))).toBe('stale_ready_revision')
		expect(rejection(start(lobby, 'b', { readyRevision: 1 }))).toBe('stale_ready_revision')
		lobby = start(lobby, 'b', { readyRevision: 2 }).lobby
		expect(lobby.game.started).not.toBeNull()
		const refused = setMetadata(lobby, 'b', { mode: 'other' }, { resetReady: true, writeId: 5 })
		expect(refused.lobby).toBe(lobby)
		expect(refused.out[0]).toMatchObject({ op: ServerOp.ERROR, payload: { writeId: 5 }, to: ['b'] })
		expect(setMetadata(lobby, 'b', { checkpoint: true }).lobby.metadata.checkpoint).toBe(true)
	})

	it('refuses a relayed authoritative action (a forged server result)', () => {
		const step = send(lobbyWith('a', 'b'), 'a', {
			cid: 'c',
			action: 'mpapi_start_game',
			to: '*',
			params: { seed: 'FORGED' },
		})
		expect(rejection(step)).toBe('authoritative_only')
		expect(delivered(step)).toEqual([])
	})

	it('refuses an unregistered action sent to the server', () => {
		const step = send(lobbyWith('a', 'b'), 'a', {
			cid: 'c',
			action: 'spdrn_player_won',
			to: 'server',
			params: {},
		})
		expect(rejection(step)).toBe('not_authoritative')
	})

	it('sets ready and broadcasts the result from the server', () => {
		const step = ready(lobbyWith('a', 'b'), 'b', true)
		expect(step.lobby.game.ready).toEqual({ b: true })
		const [msg] = delivered(step)
		expect(msg.to).toEqual(['a', 'b'])
		expect(msg.payload).toEqual({
			cid: 'r-b',
			action: 'mpapi_ready',
			from: 'server',
			to: '*',
			params: { playerId: 'b', ready: true },
		})
		expect(ready(step.lobby, 'b', false).lobby.game.ready).toEqual({})
	})

	it('rejects bad ready params', () => {
		const step = send(lobbyWith('a', 'b'), 'b', {
			cid: 'c',
			action: 'mpapi_ready',
			to: 'server',
			params: { ready: 'yes' },
		})
		expect(rejection(step)).toBe('bad_params')
	})

	it('forgets ready when a player leaves or is kicked', () => {
		let lobby = ready(lobbyWith('a', 'b', 'c'), 'b', true).lobby
		lobby = ready(lobby, 'c', true).lobby
		lobby = leave(lobby, 'b').lobby
		expect(lobby.game.ready).toEqual({ c: true })
		lobby = kick(lobby, 'a', 'c').lobby
		expect(lobby.game.ready).toEqual({})
	})

	it('only lets the host start, once everyone else is ready', () => {
		let lobby = lobbyWith('a', 'b', 'c')
		expect(rejection(start(lobby, 'b'))).toBe('not_host')
		expect(rejection(start(lobby, 'a'))).toBe('not_all_ready')
		lobby = ready(lobby, 'b', true).lobby
		expect(rejection(start(lobby, 'a'))).toBe('not_all_ready')
		lobby = ready(lobby, 'c', true).lobby
		const step = start(lobby, 'a', { stake: 3, options: { deck: 'b_red' } })
		expect(rejection(step)).toBeUndefined()
		const players = ['a', 'b', 'c'].map((id) => ({ id, displayName: id }))
		expect(step.lobby.game).toEqual({
			ready: {},
			started: {
				runId: 'RUN1',
				seed: 'SEED1234',
				stake: 3,
				options: { deck: 'b_red' },
				startedAt: 1000,
				hostId: 'a',
				players,
			},
			reports: {},
			reportOrder: [],
			settleFrom: null,
			logs: {},
			presence: players.map((p) => ({ userId: p.id, kind: 'joined', at: 1000 })),
		})
		expect(delivered(step)[0].payload).toMatchObject({
			from: 'server',
			params: {
				runId: 'RUN1',
				seed: 'SEED1234',
				stake: 3,
				options: { deck: 'b_red' },
				players,
			},
		})
	})

	it('ignores away players when checking ready', () => {
		let lobby = lobbyWith('a', 'b', 'c')
		lobby = ready(lobby, 'b', true).lobby
		lobby = disconnect(lobby, 'c', 'c-s1', 500).lobby
		expect(rejection(start(lobby, 'a'))).toBeUndefined()
	})

	it('needs two players', () => {
		expect(rejection(start(lobbyWith('a'), 'a'))).toBe('too_few_players')
	})

	it('closes the lobby to joins after the start', () => {
		let lobby = ready(lobbyWith('a', 'b'), 'b', true).lobby
		lobby = start(lobby, 'a').lobby
		expect(rejection(start(lobby, 'a'))).toBe('in_game')
		expect(rejection(ready(lobby, 'b', true))).toBe('in_game')
		expect(joinRejection(lobby, 'z', 'MultiplayerSPDRN')).toBe(
			'The game has already started',
		)
		// Members can still rejoin after a drop.
		expect(joinRejection(lobby, 'b', 'MultiplayerSPDRN')).toBeNull()
		expect(JSON.parse(labelOf(lobby)).open).toBe(false)
	})

	it('hands the game state back in the snapshot', () => {
		let lobby = ready(lobbyWith('a', 'b'), 'b', true).lobby
		expect(snapshotFor(lobby, 'b').game.ready).toEqual({ b: true })
		lobby = start(lobby, 'a').lobby
		expect(snapshotFor(lobby, 'b').game.started?.seed).toBe('SEED1234')
	})

	it('tells clients whether the started game holds a pending result', () => {
		let lobby = ready(lobbyWith('a', 'b'), 'b', true).lobby
		lobby = start(lobby, 'a').lobby
		expect(snapshotFor(lobby, 'b').game.resultPending).toBe(false)
		lobby = { ...lobby, game: { ...lobby.game, resultPending: true } }
		expect(snapshotFor(lobby, 'b').game.resultPending).toBe(true)
	})
})

describe('makeSeed', () => {
	it('makes a 16-letter Balatro seed', () => {
		const seed = makeSeed(() => '9f86d081-884c-4d63-9a0e-4e7c8e9b2f1a')
		expect(SEED_LENGTH).toBe(16)
		expect(seed).toHaveLength(SEED_LENGTH)
		expect(seed).toMatch(/^[1-9A-NP-Z]+$/)
	})

	it('draws more hex until every letter has its own, instead of padding the tail', () => {
		const uuids = ['0'.repeat(32), 'f'.repeat(32)]
		let calls = 0
		const seed = makeSeed(() => uuids[calls++])
		expect(calls).toBe(2)
		// fff = 4095, 4095 % 34 = 15 -> 'G'; a padded tail would be '1's.
		expect(seed.slice(-5)).toBe('GGGGG')
	})

	it('rejects a source that gives no hex', () => {
		expect(() => makeSeed(() => '----')).toThrow('no hex digits')
	})
})

describe('action from a player marked away', () => {
	it('relays it, marks the sender back, and tells the others', () => {
		const away = disconnect(lobbyWith('a', 'b'), 'a', 'a-s1', 500).lobby
		const step = send(away, 'a', { cid: 'c1', action: 'spdrn_player_ready', to: '*', params: {} })
		expect(delivered(step)).toHaveLength(1)
		expect(step.lobby.players.find((p) => p.id === 'a')?.awaySince).toBeNull()
		const events = sends(step, ServerOp.EVENT)
		expect(events.map((e) => (e.payload as { type: string }).type)).toEqual(['player_reconnected'])
		expect(events[0].to).toEqual(['b'])
	})

	it('still drops an action from a stranger', () => {
		const step = send(lobbyWith('a', 'b'), 'x', { cid: 'c1', action: 'spdrn_player_ready', to: '*' })
		expect(step.out).toEqual([])
	})
})
