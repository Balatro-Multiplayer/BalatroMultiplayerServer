type Blind = 'Small' | 'Big' | 'Boss'
export type BlindKey = `${number}:${Blind}`

export function blindKey(ante: number, blind: Blind): BlindKey {
	return `${ante}:${blind}`
}

// One player's non-PvP results. A skip is reported as beaten.
type BlindResult = 'beaten' | 'failed'
export type BlindResults = Partial<Record<BlindKey, BlindResult>>

export function recordBlindResult(
	results: BlindResults,
	key: BlindKey,
	result: BlindResult,
): BlindResults {
	if (results[key] === 'failed') return results
	return { ...results, [key]: result }
}

// Only losing the last life on a non-PvP blind starts a pending death.
// The dead player may leave without forfeiting; only opponent presence matters.
export interface PendingDeath {
	playerId: string
	blindKey: BlindKey
}

interface Opponent {
	id: string
	lives: number
	present: boolean
	results: BlindResults
}

export type DeathDecision =
	| { kind: 'pending' }
	| { kind: 'draw' }
	| { kind: 'win'; winner: string }

// On failure, count the life loss before deciding whether the opponent survived.
export function decidePendingDeath(
	pending: PendingDeath,
	opponent: Opponent,
): DeathDecision {
	const result = opponent.results[pending.blindKey]
	if (result === 'beaten') return { kind: 'win', winner: opponent.id }
	if (opponent.lives <= 0) return { kind: 'draw' }
	if (result === 'failed') return { kind: 'win', winner: opponent.id }
	if (!opponent.present) return { kind: 'win', winner: pending.playerId }
	return { kind: 'pending' }
}
