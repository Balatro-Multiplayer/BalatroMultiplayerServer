// Only retain the parts of a relay that can affect a comparison. Never retain
// action payloads, replay events, or the host's referee checkpoint.
import { normalizeScore } from '../../../packages/types/src/big-score'
import { paramsObject } from '../lobby/draft_support'
import { type RoundDecision, decideRound } from './rules'

type Params = Record<string, unknown>
export type Players = [string, string]
export type Lives = Record<string, number>

interface Report {
	revision: number
	score: string
	handsLeft: number
}

export interface HostDecision {
	revisions: [number, number]
	kind: 'tie' | 'lose-life' | 'match-over'
	loser?: string
	winner?: string
	lives?: Lives
}

export interface Round {
	id: string
	step: number
	reports: Record<string, Report[]>
	latest?: RoundDecision
	host?: HostDecision
	compared?: boolean
}

function counter(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

// commit_round_start: entry_id alone can also identify a legacy blind.
export function readStart(
	p: Params,
	runId: string,
	[a, b]: Players,
): Round | 'other-run' | undefined {
	const id = p.round_id
	const entries = paramsObject(p.entries)
	const first = paramsObject(entries[a])
	const second = paramsObject(entries[b])
	if (
		typeof first.run_id === 'string' &&
		first.run_id === second.run_id &&
		first.run_id !== runId
	)
		return 'other-run'
	if (
		typeof id !== 'string' ||
		!/^[a-zA-Z0-9_:-]{1,64}$/.test(id) ||
		p.entry_id !== id ||
		p.shared_rules !== undefined ||
		Object.keys(entries).length !== 2 ||
		first.run_id !== runId ||
		second.run_id !== runId ||
		!counter(first.step) ||
		first.step !== second.step
	)
		return
	return { id, step: first.step, reports: { [a]: [], [b]: [] } }
}

const HISTORY_LIMIT = 16

// Descending by revision, not arrival. A delayed hand can fill a hole, but
// cannot roll back the latest total or displace newer evidence.
export function rememberReport(history: Report[], p: Params) {
	const { revision, handsLeft } = p
	if (!counter(revision) || revision === 0 || !counter(handsLeft)) return
	const score = typeof p.score === 'string' ? normalizeScore(p.score) : null
	if (score === null) return 'invalid'
	const prior = history.find((r) => r.revision === revision)
	if (prior) {
		if (prior.score !== score || prior.handsLeft !== handsLeft)
			return 'conflict'
		return
	}
	history.push({ revision, score, handsLeft })
	history.sort((x, y) => y.revision - x.revision)
	if (history.length > HISTORY_LIMIT) history.pop()
	return history[0].revision === revision ? 'latest' : 'historical'
}

export function readOutcome(
	p: Params,
	[a, b]: Players,
): HostDecision | 'missing-revisions' | undefined {
	const revisions = paramsObject(p.revisions)
	const left = revisions[a]
	const right = revisions[b]
	if (!counter(left) || !counter(right)) return 'missing-revisions'
	if (Object.keys(revisions).length !== 2) return

	const outcome = paramsObject(p.outcome)
	const params = paramsObject(outcome.params)
	const lives = paramsObject(p.lives)
	const aLives = lives[a]
	const bLives = lives[b]
	const totals =
		counter(aLives) && counter(bLives)
			? { [a]: aLives, [b]: bLives }
			: undefined
	const accepted: [number, number] = [left, right]
	if (params.pvp_timer_lost || params.draw || params.winner_team_id) return
	if (outcome.key === 'pvp_win') {
		const winner = params.winner_id
		if (winner === a || winner === b)
			return { revisions: accepted, kind: 'match-over', winner, lives: totals }
	}
	if (outcome.key === 'pvp_end_pvp') {
		const loser = params.loser_id
		if (loser === '') return { revisions: accepted, kind: 'tie', lives: totals }
		if (loser === a || loser === b)
			return { revisions: accepted, kind: 'lose-life', loser, lives: totals }
	}
}

// The live prediction uses the latest pair. For a comparison, always go
// back to the exact pair the host says it used, even if newer hands arrived.
export function decisionAtReports(
	round: Round,
	[a, b]: Players,
	lives?: Lives,
	revisions?: [number, number],
) {
	const report = (id: string, index: number) =>
		revisions
			? round.reports[id].find((r) => r.revision === revisions[index])
			: round.reports[id][0]
	const left = report(a, 0)
	const right = report(b, 1)
	if (!left || !right) return
	return decideRound(
		{ id: a, ...left, lives: lives?.[a] },
		{ id: b, ...right, lives: lives?.[b] },
	)
}

export function compareOutcome(
	expected: RoundDecision,
	host: HostDecision,
	livesAfter?: Lives,
) {
	if (expected.kind === 'continue') return 'early-resolution'
	if (expected.kind === 'tie' || host.kind === 'tie') {
		if (expected.kind !== host.kind) return 'tie'
	} else if (host.kind === 'lose-life' && expected.loser !== host.loser) {
		return 'loser'
	}
	// Without a complete life history we can check that the round was
	// decisive, but not that it ended the match or who won the match.
	if (!livesAfter) return
	if (expected.kind !== host.kind) return 'match-end'
	if (expected.kind === 'match-over' && expected.winner !== host.winner)
		return 'winner'
	if (host.lives) {
		for (const id of Object.keys(livesAfter)) {
			if (host.lives[id] !== livesAfter[id]) return 'lives'
		}
	}
}
