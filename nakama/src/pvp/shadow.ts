// Match-local diagnostics only. This state never enters Lobby, a checkpoint,
// a run record, or an outbound message. Start only at a server run boundary:
// joining a resumed run would miss earlier life changes.
import { paramsObject } from '../lobby/draft_support'
import {
	type ActionEnvelope,
	BROADCAST_TARGET,
	SERVER_TARGET,
	ServerOp,
} from '../lobby/protocol'
import type { Lobby, Step } from '../lobby/state'
import { PVP_MOD_ID } from '../standing/pvp_version'
import {
	type HostDecision,
	type Players,
	type Round,
	compareOutcome,
	decisionAtReports,
	readOutcome,
	readStart,
	rememberReport,
} from './evidence'
import { type LifeHistory, knownLives, observeLife } from './life_history'

export interface Shadow {
	runId: string
	hostId: string
	players: Players
	history?: LifeHistory
	starts: { id: string; step: number }[]
	round?: Round
}

// PvP flow.lua's ranked metadata, plus the draft and checkpoint writes.
// Unknown gameplay options opt out, not in. The ranked queue plays Nemesis;
// attrition alone would also admit Teams, Manhunt and Royale.
const rankedFields = [
	'kind',
	'queue_mode',
	'gamemode',
	'ruleset',
	'deck',
	'stake',
	'cocktail_recipe',
	'starting_lives',
	'pvp_start_round',
	'manhunt_hunter_lives',
	'trap_cards',
	'shared_pvp_rules',
	'timer',
	'team_based',
	'manhunt',
	'_pvp_ref',
]

function standard(lobby: Lobby): boolean {
	const game = lobby.game.started
	if (!game?.runId || lobby.modId !== PVP_MOD_ID) return false
	if (
		lobby.rankedMode !== 'pvp_ranked_expanded' ||
		lobby.gameMode !== 'ranked:pvp_ranked_expanded'
	)
		return false
	if (game.players.length !== 2 || game.players[0].id === game.players[1].id)
		return false
	if (game.hostId !== lobby.hostId || lobby.teamPlan) return false
	if (
		lobby.sharedRules?.run === game.runId ||
		lobby.almanac?.run === game.runId
	)
		return false

	const options = paramsObject(game.options)
	const m = lobby.metadata
	return (
		options.queue_mode === 'pvp_nemesis' &&
		Object.keys(options).length === 1 &&
		m.kind === 'ranked' &&
		m.queue_mode === options.queue_mode &&
		m.gamemode === 'gamemode_mp_attrition' &&
		m.ruleset === 'ruleset_mp_expanded' &&
		m.deck !== 'Almanac' &&
		[m.team_based, m.manhunt, m.shared_pvp_rules, m.trap_cards].every(
			(v) => v === undefined || v === false,
		) &&
		(m.timer === undefined || m.timer === true) &&
		(m.starting_lives === undefined || m.starting_lives === 4) &&
		(m.pvp_start_round === undefined || m.pvp_start_round === 2) &&
		Object.keys(m).every((key) => rankedFields.indexOf(key) !== -1)
	)
}

// At most one comparison per start, plus one reason for stopping the run.
const MAX_ROUNDS = 32

function log(
	logger: nkruntime.Logger,
	run: Shadow,
	status: string,
	detail = {},
) {
	logger.info(
		'pvp_shadow %s',
		JSON.stringify({
			run: run.runId,
			round: run.round?.id,
			players: run.players,
			status,
			livesKnown: !!knownLives(run.history, run.players),
			...detail,
		}),
	)
}

function closeRound(run: Shadow, logger: nkruntime.Logger) {
	const round = run.round
	if (!round || round.compared) return
	const expected = round.latest
	const revisions = run.players.map((id) => round.reports[id][0]?.revision)
	if (round.host || !expected) {
		log(logger, run, 'missing-evidence', { revisions, host: round.host })
	} else {
		log(
			logger,
			run,
			expected.kind === 'continue' ? 'waiting' : 'missing-outcome',
			{ revisions, expected },
		)
	}
	run.history = undefined
}

function compare(run: Shadow, round: Round, logger: nkruntime.Logger) {
	const host = round.host
	if (!host || round.compared) return
	const lives = knownLives(run.history, run.players)
	const expected = decisionAtReports(round, run.players, lives, host.revisions)
	if (!expected) return // Wait for late evidence until the next blind or run close.
	round.compared = true
	if (lives && 'loser' in expected && expected.livesLeft !== undefined)
		lives[expected.loser] = expected.livesLeft
	const reason = compareOutcome(expected, host, lives)
	const status = reason
		? 'disagreement'
		: lives && host.lives
			? 'agree'
			: 'round-only'
	log(logger, run, status, { reason, expected, host, expectedLives: lives })
	// Never initialize or repair our totals from a host assertion.
	if (reason || !lives || expected.kind === 'match-over')
		run.history = undefined
	else if (run.history && expected.kind === 'lose-life') {
		run.history[expected.loser] = {
			lives: lives[expected.loser],
			guarded: true,
		}
	}
}

function sameOutcome(x: HostDecision, y: HostDecision, players: Players) {
	return (
		x.kind === y.kind &&
		x.loser === y.loser &&
		x.winner === y.winner &&
		players.every(
			(id, i) =>
				x.revisions[i] === y.revisions[i] && x.lives?.[id] === y.lives?.[id],
		)
	)
}

// Returns a reason to retire this observer, never a gameplay effect.
function observeAction(
	run: Shadow,
	message: ActionEnvelope,
	logger: nkruntime.Logger,
) {
	const { action, from, to } = message
	if (
		message.responseTo ||
		from === SERVER_TARGET ||
		run.players.indexOf(from) < 0
	)
		return
	const reachesHost = to === BROADCAST_TARGET || to === run.hostId
	const round = run.round
	const p = paramsObject(message.params)
	switch (action) {
		case 'pvp_forfeit':
		case 'pvp_fail_pvp_timer':
			if (reachesHost) return action
			return
		case 'pvp_timer_hand_lost':
		case 'pvp_player_won':
		case 'pvp_reseed':
		case 'pvp_start_game':
		case 'pvp_stop_game':
		case 'pvp_end_pvp':
			return action
		case 'pvp_win':
			// A match result can also be resent standalone after round_state.
			if (round && !round.host) return action
			return
		case 'pvp_new_round':
		case 'pvp_blind_result':
		case 'pvp_fail_round':
		case 'pvp_fail_timer':
		case 'pvp_player_lives': {
			if (!reachesHost || !run.history) return
			const inPvp = !!round && !round.compared
			run.history = observeLife(run.history, from, action, p, inPvp)
			if (round && inPvp)
				round.latest = decisionAtReports(
					round,
					run.players,
					knownLives(run.history, run.players),
				)
			return
		}
		case 'pvp_start_blind': {
			// Direct sends recover a previously broadcast start.
			if (from !== run.hostId || to !== BROADCAST_TARGET) return
			const start = readStart(p, run.runId, run.players)
			if (start === 'other-run') return
			if (!start) return 'unsupported-start'
			const prior = run.starts.find((s) => s.id === start.id)
			if (prior)
				return prior.step === start.step ? undefined : 'conflicting-start'
			if (round && start.step <= round.step) return 'conflicting-start'
			closeRound(run, logger)
			if (run.starts.length >= MAX_ROUNDS) return 'round-limit'
			// Entry sync numbers blinds as 3 * ante + blind. A gap between
			// standard boss blinds may hide a loss; don't guess the life total.
			if (start.step !== (round ? round.step + 3 : 2 * 3 + 3))
				run.history = undefined
			run.starts.push({ id: start.id, step: start.step })
			run.round = start
			return
		}
		case 'pvp_play_hand': {
			if (!reachesHost || !round || p.round_id !== round.id) return
			const change = rememberReport(round.reports[from], p)
			if (!change) return
			if (change === 'invalid' || change === 'conflict')
				return `${change}-report`
			if (change === 'latest' && !round.compared)
				round.latest = decisionAtReports(
					round,
					run.players,
					knownLives(run.history, run.players),
				)
			compare(run, round, logger)
			return
		}
		case 'pvp_round_state': {
			if (
				from !== run.hostId ||
				!round ||
				p.round_id !== round.id ||
				!p.outcome
			)
				return
			const host = readOutcome(p, run.players)
			if (host === 'missing-revisions') return host
			if (!host) return 'unsupported-outcome'
			if (round.host && !sameOutcome(round.host, host, run.players))
				return 'conflicting-outcome'
			round.host = host
			compare(run, round, logger)
		}
	}
}

export function observeStep(
	current: Shadow | undefined,
	previous: Lobby,
	step: Step,
	logger: nkruntime.Logger,
): Shadow | undefined {
	let run = current
	const lobby = step.lobby
	const game = lobby.game.started
	if (run && game?.runId !== run.runId) {
		closeRound(run, logger)
		run = undefined
	}
	if (!game) return
	if (!run && previous.game.started?.runId === game.runId) return
	if (!standard(lobby)) {
		if (run) log(logger, run, 'unsupported', { reason: 'config-or-roster' })
		return
	}
	if (!run) {
		const [a, b] = game.players
		const lives = lobby.metadata.starting_lives
		run = {
			runId: game.runId,
			hostId: game.hostId,
			players: [a.id, b.id],
			starts: [],
			history:
				lives === 4
					? {
							[a.id]: { lives, guarded: false },
							[b.id]: { lives, guarded: false },
						}
					: undefined,
		}
	}
	if (
		lobby.hostId !== run.hostId ||
		lobby.players.length !== 2 ||
		lobby.players.some(
			(p) => p.awaySince !== null || !run.players.includes(p.id),
		)
	) {
		log(logger, run, 'unsupported', { reason: 'config-or-roster' })
		return
	}
	// Read only envelopes the relay actually emitted, after sender, target and
	// rate checks, with the server-stamped sender. Never inspect raw requests.
	for (const out of step.out) {
		if (out.kind !== 'send' || out.op !== ServerOp.ACTION) continue
		const message = out.payload as ActionEnvelope
		const reason = observeAction(run, message, logger)
		if (reason) {
			let status = 'unsupported'
			if (reason.startsWith('conflict')) status = 'conflict'
			if (reason === 'missing-revisions' || reason === 'invalid-report')
				status = 'missing-evidence'
			const revision = paramsObject(message.params).revision
			log(logger, run, status, {
				reason,
				from: message.from,
				revision: typeof revision === 'number' ? revision : undefined,
			})
			return
		}
	}
	return run
}
