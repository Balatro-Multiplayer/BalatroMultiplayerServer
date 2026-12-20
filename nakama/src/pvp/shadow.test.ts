import { afterEach, describe, expect, it, vi } from 'vitest'
import { type LobbyMatchState, lobbyMatchLoop } from '../lobby/match'
import { ClientOp, RUNS_COLLECTION, ServerOp } from '../lobby/protocol'
import { type Lobby, join, newLobby } from '../lobby/state'
import { fakeLogger, fakeNk, serverCtx } from '../testing/fake_nk'

const ranked = {
	kind: 'ranked',
	queue_mode: 'pvp_nemesis',
	gamemode: 'gamemode_mp_attrition',
	ruleset: 'ruleset_mp_expanded',
	starting_lives: 4,
	pvp_start_round: 2,
	trap_cards: false,
	shared_pvp_rules: false,
	timer: true,
}

// Drive the actual match adapter, including relay guards, ticks and settlement.
function match({
	flag = 'true',
	metadata = {},
	overrides = {},
	brokenLogger = false,
}: {
	flag?: string
	metadata?: Record<string, unknown>
	overrides?: Partial<Lobby>
	brokenLogger?: boolean
} = {}) {
	const ctx = serverCtx(flag ? { PVP_SHADOW_REFEREE: flag } : {})
	const nk = fakeNk({
		binaryToString: (s: string) => s,
		sha256Hash: (s: string) => `hash-${s.length}`,
	})
	const diagnostics: Record<string, unknown>[] = []
	const logger = {
		...fakeLogger,
		info(format: string, text: string) {
			if (format !== 'pvp_shadow %s') return
			diagnostics.push(JSON.parse(text))
			if (brokenLogger) throw new Error('test diagnostic failure')
		},
	}
	const dispatcher = {
		broadcastMessage: vi.fn(),
		matchLabelUpdate: vi.fn(),
		matchKick: vi.fn(),
	}
	let lobby = newLobby({
		code: 'ABC123',
		modId: 'MultiplayerPvP',
		creatorId: 'a',
		maxPlayers: 2,
		rankedMode: 'pvp_ranked_expanded',
		gameMode: 'ranked:pvp_ranked_expanded',
		now: 0,
		graceMs: 10000,
	})
	const presences: LobbyMatchState['presences'] = {}
	for (const id of ['a', 'b']) {
		lobby = join(lobby, id, id, {
			displayName: id,
			preferredJoker: null,
			mods: null,
		}).lobby
		presences[id] = { userId: id, sessionId: id, username: id, node: 'n' }
	}
	let state: LobbyMatchState = {
		lobby: { ...lobby, metadata: { ...ranked, ...metadata }, ...overrides },
		pendingInfo: {},
		presences,
		label: '',
	}
	function send(from: string, opCode: number, data: unknown) {
		const result = lobbyMatchLoop(
			ctx,
			logger,
			nk as never,
			dispatcher as never,
			1,
			state,
			[
				{
					sender: { userId: from },
					opCode,
					data: JSON.stringify(data),
				} as never,
			],
		)
		if (!result) throw new Error('unexpected lobby close')
		state = result.state
	}
	const action = (from: string, key: string, params: unknown, to = '*') =>
		send(from, ClientOp.ACTION, { action: key, params, to, from: 'forged' })
	const server = (key: string, params = {}) =>
		action('a', `mpapi_${key}`, params, 'server')
	action('b', 'mpapi_ready', { ready: true }, 'server')
	server('start_game', { options: { queue_mode: 'pvp_nemesis' } })
	function start(id = 'one', step = 9, run = state.lobby.game.started?.runId) {
		const entry = { run_id: run, step, revision: 1, client_id: 'client' }
		action('a', 'pvp_start_blind', {
			round_id: id,
			entry_id: id,
			entries: { a: entry, b: entry },
		})
	}
	function hand(
		from: string,
		score: string,
		handsLeft: number,
		revision = 1,
		id = 'one',
		to = '*',
	) {
		action(
			from,
			'pvp_play_hand',
			{ round_id: id, revision, score, handsLeft },
			to,
		)
	}
	function result(
		loser: string,
		a = 1,
		b = 1,
		id = 'one',
		lives = { a: 4, b: 3 },
	) {
		action('a', 'pvp_round_state', {
			round_id: id,
			revisions: { a, b },
			lives,
			outcome: {
				key: 'pvp_end_pvp',
				params: { loser_id: loser, pvp_timer_lost: false },
			},
		})
	}
	return {
		send,
		action,
		server,
		start,
		hand,
		result,
		diagnostics,
		dispatcher,
		nk,
		get state() {
			return state
		},
	}
}

afterEach(() => vi.restoreAllMocks())

describe('shadow evidence', () => {
	it('[round.play] catches an outcome while both players have hands', () => {
		const m = match()
		m.start()
		m.hand('a', '99', 1)
		m.hand('b', '1', 1)
		m.result('b')
		expect(m.diagnostics).toMatchObject([
			{ status: 'disagreement', reason: 'early-resolution' },
		])
	})

	it('[round.tie] checks a tie, including both unchanged life totals', () => {
		const m = match()
		m.start()
		m.hand('a', '500', 0)
		m.hand('b', '500', 0)
		m.result('', 1, 1, 'one', { a: 4, b: 4 })
		expect(m.diagnostics).toMatchObject([
			{ status: 'agree', expected: { kind: 'tie' } },
		])
	})

	it('never turns a logged 6600 into an unreported 6694', () => {
		const m = match()
		m.start()
		m.hand('a', '94', 1)
		m.server('log_event', {
			t: 1,
			opcode: 'hand_scored',
			args: ['6600'],
			ack: true,
		})
		m.hand('b', '4428', 0)
		expect(m.state.lobby.game.logs.a.lines).toHaveLength(1)
		expect(m.state.shadow?.round?.latest).toEqual({ kind: 'continue' })
		m.server('abandon_game')
		expect(m.diagnostics).toMatchObject([
			{ status: 'waiting', expected: { kind: 'continue' } },
		])
		expect(m.state.shadow).toBeUndefined()
	})

	it('[round.loss] uses the reported cumulative total, not a sum, and retries do not cost another life', () => {
		const m = match()
		m.start()
		m.hand('a', '94', 1)
		m.hand('b', '4428', 0)
		m.start()
		m.hand('a', '6694', 0, 2)
		expect(m.state.shadow?.round?.latest).toEqual({
			kind: 'lose-life',
			loser: 'b',
			livesLeft: 3,
		})
		expect(m.state.shadow?.round?.reports.a[0].score).toBe('6694')
		m.hand('a', '6694', 0, 2, 'one', 'a')
		m.action('a', 'pvp_player_lives', { player_id: 'b', lost: 1, lives: 3 })
		m.result('b', 2)
		m.result('b', 2)
		m.action('b', 'pvp_new_round', {})
		m.start('two', 12)
		m.start()
		m.hand('a', '6694', 0, 2)
		m.hand('a', '10', 0, 1, 'two')
		m.hand('b', '6700', 0, 1, 'two')
		m.result('a', 1, 1, 'two', { a: 3, b: 3 })
		expect(m.diagnostics).toMatchObject([
			{ round: 'one', status: 'agree', expected: { loser: 'b', livesLeft: 3 } },
			{ round: 'two', status: 'agree', expectedLives: { a: 3, b: 3 } },
		])
	})

	it('[round.chase] compares the revisions the host accepted, even when the latest pair disagrees', () => {
		const m = match()
		m.start()
		m.hand('a', '94', 1)
		m.hand('a', '6694', 0, 2)
		m.hand('b', '4428', 0)
		m.action(
			'a',
			'pvp_round_state',
			{ round_id: 'one', revisions: { a: 1, b: 1 } },
			'b',
		)
		expect(m.state.shadow?.round?.latest?.kind).toBe('lose-life')
		expect(m.diagnostics).toEqual([])
		m.result('b', 1)
		expect(m.diagnostics).toMatchObject([
			{ status: 'disagreement', reason: 'early-resolution' },
		])
	})

	it('[round.score] can fill a hole after an outcome; normalizes equivalent score text on retry', () => {
		const m = match()
		m.start()
		m.hand('a', '100', 0, 2)
		m.hand('a', '2,1', 0, 2)
		m.hand('b', '200', 0, 3)
		m.result('', 2, 1, 'one', { a: 4, b: 4 })
		expect(m.diagnostics).toEqual([])
		m.hand('b', '100', 0, 1, 'one', 'a')
		expect(m.diagnostics).toMatchObject([
			{ status: 'agree', expected: { kind: 'tie' } },
		])
	})

	it('does not roll back; a decidable pair without an outcome is reported at restart', () => {
		const m = match()
		m.start()
		m.hand('a', '101', 0, 2)
		m.hand('a', '94', 1)
		m.hand('b', '100', 0)
		const old = m.state.lobby.game.started?.runId
		m.server('restart_game')
		expect(m.diagnostics).toMatchObject([
			{ run: old, status: 'missing-outcome', expected: { loser: 'b' } },
		])
		expect(m.state.shadow?.round).toBeUndefined()
		expect(m.state.shadow?.runId).not.toBe(old)
		m.result('b', 2)
		m.start('one', 9, old)
		m.start('new')
		expect(m.state.shadow?.round?.id).toBe('new')
		expect(m.diagnostics).toHaveLength(1)
	})

	it('bounds history and calls evicted revisions missing, not disagreements', () => {
		const m = match()
		m.start()
		for (let i = 1; i <= 50; i++) m.hand('a', String(i), 1, i)
		expect(m.state.shadow?.round?.reports.a).toHaveLength(16)
		m.hand('b', '1', 0)
		m.result('b')
		m.result('b')
		m.server('abandon_game')
		expect(m.diagnostics).toMatchObject([{ status: 'missing-evidence' }])
	})

	it('does not substitute zero or the latest report for missing evidence', () => {
		const m = match()
		m.start()
		m.hand('a', '1e100', 0)
		m.hand('b', '0', 0)
		m.result('b')
		expect(m.diagnostics).toMatchObject([
			{ status: 'missing-evidence', reason: 'invalid-report' },
		])
		const n = match()
		n.start()
		n.hand('a', '9000', 0)
		n.hand('b', '100', 0)
		n.action('a', 'pvp_round_state', {
			round_id: 'one',
			outcome: { key: 'pvp_end_pvp', params: { loser_id: 'a' } },
		})
		expect(n.diagnostics).toMatchObject([
			{ status: 'missing-evidence', reason: 'missing-revisions' },
		])
	})

	it('separates conflicting duplicates from rule disagreements', () => {
		const m = match()
		m.start()
		m.hand('a', '1', 0)
		m.hand('a', '2', 0)
		m.hand('b', '3', 0)
		m.result('a')
		expect(m.diagnostics).toMatchObject([
			{ status: 'conflict', reason: 'conflict-report' },
		])
		const n = match()
		n.start()
		n.result('a')
		n.result('b')
		expect(n.diagnostics).toMatchObject([{ reason: 'conflicting-outcome' }])
	})

	it('bounds diagnostics for a flood of new starts', () => {
		const m = match()
		for (let i = 0; i < 60; i++) m.start(`r${i}`, 9 + 3 * i)
		expect(m.diagnostics).toHaveLength(33)
		expect(m.diagnostics[32]).toMatchObject({ reason: 'round-limit' })
		expect(m.state.shadow).toBeUndefined()
	})
})

describe('life history before a scored round', () => {
	function failure(
		m: ReturnType<typeof match>,
		blind: string,
		cause = 'pvp_fail_round',
	) {
		m.action('b', 'pvp_blind_result', { ante: 2, blind, beaten: false })
		m.action('b', cause, {})
	}

	function loss(m: ReturnType<typeof match>, lives: number) {
		m.action('a', 'pvp_player_lives', { player_id: 'b', lost: 1, lives })
	}

	function compareNextRound(m: ReturnType<typeof match>, b: number) {
		m.start()
		m.action('b', 'pvp_new_round', {})
		m.hand('a', '80', 0)
		m.hand('b', '90', 1)
		m.result('a', 1, 1, 'one', { a: 3, b })
		return m.diagnostics
	}

	it('[blind.loss] checks the next total independently of a host life broadcast', () => {
		const m = match()
		failure(m, 'Small')
		loss(m, 1)
		expect(compareNextRound(m, 1)).toMatchObject([
			{
				status: 'disagreement',
				reason: 'lives',
				expectedLives: { a: 3, b: 3 },
			},
		])
	})

	it('[blind.guard] does not charge a second failure in the same round', () => {
		const m = match()
		failure(m, 'Small')
		loss(m, 3)
		failure(m, 'Small')
		expect(compareNextRound(m, 3)).toMatchObject([{ status: 'agree' }])
	})

	it('[blind.rearm] counts another loss in the next round', () => {
		const m = match()
		failure(m, 'Small')
		loss(m, 3)
		m.action('b', 'pvp_new_round', {})
		failure(m, 'Big')
		loss(m, 2)
		expect(compareNextRound(m, 2)).toMatchObject([{ status: 'agree' }])
	})

	it('[timer.ante] counts charged expiries independently of the blind guard', () => {
		const m = match()
		failure(m, 'Small', 'pvp_fail_timer')
		loss(m, 3)
		failure(m, 'Small')
		loss(m, 2)
		failure(m, 'Small', 'pvp_fail_timer')
		loss(m, 1)
		expect(compareNextRound(m, 1)).toMatchObject([{ status: 'agree' }])
	})

	it('keeps checking round facts when a charge cannot be paired', () => {
		const m = match()
		failure(m, 'Small')
		expect(compareNextRound(m, 2)).toMatchObject([
			{ status: 'round-only', livesKnown: false },
		])
	})

	it('cannot use a scored life announcement to fill a missing blind loss', () => {
		const m = match()
		failure(m, 'Small')
		m.start()
		m.action('b', 'pvp_new_round', {})
		m.hand('a', '90', 1)
		m.hand('b', '80', 0)
		loss(m, 2)
		m.result('b', 1, 1, 'one', { a: 4, b: 2 })
		expect(m.diagnostics).toMatchObject([
			{ status: 'round-only', livesKnown: false },
		])
	})
})

describe('scope and life evidence', () => {
	it.each([
		{ queue_mode: 'pvp_teams' },
		{ queue_mode: 'pvp_manhunt' },
		{ manhunt: true },
		{ team_based: true },
		{ shared_pvp_rules: true },
		{ ruleset: 'ruleset_mp_almanac' },
		{ ruleset: undefined },
		{ gamemode: 'gamemode_mp_showdown' },
		{ starting_lives: 8 },
		{ custom_rules: true },
		{ deck: 'Almanac' },
	])('does not infer standard rules from two players: %o', (metadata) => {
		const m = match({ metadata })
		m.start()
		expect(m.state.shadow).toBeUndefined()
	})

	it('requires the ranked Expanded ticket, PvP mod and original players', () => {
		const variants: Partial<Lobby>[] = [
			{ rankedMode: 'pvp_ranked_almanac' },
			{ gameMode: 'pvp_teams' },
			{ modId: 'other' },
			{ teamPlan: [['a'], ['b']] },
		]
		for (const overrides of variants)
			expect(match({ overrides }).state.shadow).toBeUndefined()
		const m = match()
		m.start()
		m.send('a', ClientOp.LEAVE, {})
		expect(m.state.lobby.hostId).toBe('b')
		expect(m.state.shadow).toBeUndefined()
	})

	it('skips legacy, shared and wrong-run starts', () => {
		for (const start of [
			{},
			{ entry_id: 'r' },
			{ round_id: 'r', shared_rules: {} },
		]) {
			const m = match()
			m.action('a', 'pvp_start_blind', start)
			expect(m.state.shadow?.round).toBeUndefined()
		}
		const m = match()
		m.start('r', 9, 'prior-run')
		expect(m.state.shadow?.round).toBeUndefined()
	})

	it.each(['pvp_fail_pvp_timer', 'pvp_timer_hand_lost', 'pvp_forfeit'])(
		'stops for %s, not for having a timer enabled',
		(key) => {
			const m = match()
			m.start()
			expect(m.state.shadow?.round?.id).toBe('one')
			m.action('a', key, { player_id: 'a' })
			m.result('b')
			expect(m.diagnostics).toMatchObject([
				{ status: 'unsupported', reason: key },
			])
		},
	)

	it('compares the round without trusting lives in a checkpoint or after non-PvP losses', () => {
		const m = match()
		m.action('b', 'pvp_fail_round', {})
		m.send('a', ClientOp.SET_METADATA, {
			metadata: { _pvp_ref: { players: { b: { lives: 1 } } } },
		})
		m.start()
		m.hand('a', '20,2', 2)
		m.hand('b', '100,1', 0)
		m.result('a')
		expect(m.diagnostics).toMatchObject([
			{ status: 'disagreement', reason: 'loser', livesKnown: false },
		])
	})

	it('distinguishes a wrong life count from an unknown starting count', () => {
		const m = match()
		m.start()
		m.hand('a', '1', 0)
		m.hand('b', '2', 0)
		m.result('a', 1, 1, 'one', { a: 1, b: 4 })
		expect(m.diagnostics).toMatchObject([
			{ status: 'disagreement', reason: 'lives' },
		])

		const n = match({ metadata: { starting_lives: undefined } })
		n.start()
		n.hand('a', '1', 0)
		n.hand('b', '2', 0)
		n.action('a', 'pvp_round_state', {
			round_id: 'one',
			revisions: { a: 1, b: 1 },
			lives: { a: 4, b: 0 },
			outcome: { key: 'pvp_win', params: { winner_id: 'a' } },
		})
		expect(n.diagnostics).toMatchObject([
			{ status: 'round-only', livesKnown: false },
		])
	})

	it('does not assume four lives if the first observed start is already in ante three', () => {
		const m = match()
		m.start('one', 12)
		m.hand('a', '10', 0)
		m.hand('b', '20', 0)
		m.result('a', 1, 1, 'one', { a: 2, b: 4 })
		expect(m.diagnostics).toMatchObject([
			{ status: 'round-only', expected: { loser: 'a' } },
		])
	})

	it('[round.match] checks absolute lives and match winner only from independent history', () => {
		const m = match()
		for (let i = 1; i <= 4; i++) {
			m.start(`r${i}`, 6 + 3 * i)
			m.hand('a', '3', 1, 1, `r${i}`)
			m.hand('b', '2', 0, 1, `r${i}`)
			if (i < 4) {
				m.result('b', 1, 1, `r${i}`, { a: 4, b: 4 - i })
				m.action('b', 'pvp_new_round', {})
			}
		}
		m.action('a', 'pvp_round_state', {
			round_id: 'r4',
			revisions: { a: 1, b: 1 },
			lives: { a: 4, b: 0 },
			outcome: { key: 'pvp_win', params: { winner_id: 'b' } },
		})
		expect(m.diagnostics[3]).toMatchObject({
			reason: 'winner',
			expected: { winner: 'a' },
		})
	})
})

describe('noninterference', () => {
	it('sees only accepted, host-deliverable hands and host decisions', () => {
		const m = match()
		m.start()
		m.hand('b', '2', 0, 1, 'one', 'b')
		m.hand('b', '2', 0, 1, 'one', 'stranger')
		m.hand('other', '2', 0)
		m.action('b', 'pvp_round_state', { round_id: 'one', outcome: {} })
		m.action('b', 'pvp_play_hand', { round_id: 'one', revision: 0 })
		m.state.lobby.actionBudget.b = { tokens: 0, at: Date.now() + 1000 }
		m.hand('b', '2', 0)
		expect(m.state.shadow?.round?.reports.b).toEqual([])
		expect(m.diagnostics).toEqual([])
		expect(m.dispatcher.broadcastMessage).toHaveBeenCalledWith(
			ServerOp.ACTION_REJECTED,
			expect.stringContaining('rate_limited'),
			expect.anything(),
			null,
			true,
		)
	})

	it('default off, enabled and throwing observers deliver and store the same game', () => {
		vi.spyOn(Date, 'now').mockReturnValue(100000)
		function play(flag: string, brokenLogger = false) {
			const m = match({ flag, brokenLogger })
			m.start()
			m.hand('a', '4', 0)
			m.hand('b', '3', 0)
			m.result('a')
			m.server('log_event', {
				opcode: 'hand_scored',
				t: 1,
				args: ['4'],
				ack: true,
			})
			const placements = [
				{ playerId: 'a', place: 2 },
				{ playerId: 'b', place: 1 },
			]
			m.server('report_result', { placements })
			m.action('b', 'mpapi_report_result', { placements }, 'server')
			expect(m.diagnostics).toHaveLength(flag === 'true' ? 1 : 0)
			expect(m.state.shadow).toBeUndefined()
			expect(m.state.lobby.game.started).toBeNull()
			expect(
				[...m.nk.objects.keys()].some((k) =>
					k.startsWith(`${RUNS_COLLECTION}/`),
				),
			).toBe(true)
			return {
				lobby: m.state.lobby,
				wire: m.dispatcher.broadcastMessage.mock.calls,
				stored: m.nk.objects,
				notifications: m.nk.notifications,
			}
		}
		const off = play('')
		expect(play('false')).toEqual(off)
		expect(play('true')).toEqual(off)
		expect(play('true', true)).toEqual(off)
	})
})
