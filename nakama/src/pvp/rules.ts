import { compareScores } from '../../../packages/types/src/big-score'

export interface Player {
	id: string
	score: string
	handsLeft: number
	lives?: number
}

export type RoundDecision =
	| { kind: 'continue' }
	| { kind: 'tie' }
	| { kind: 'lose-life'; loser: string; livesLeft?: number }
	| { kind: 'match-over'; loser: string; livesLeft: 0; winner: string }

// Standard 1v1. Scores are cumulative. Lives, when known, are BEFORE this round.
export function decideRound(a: Player, b: Player): RoundDecision {
	const scores = compareScores(a.score, b.score)
	if (scores === null) throw new Error('Expected valid score text')

	if (scores === 0) {
		if (a.handsLeft === 0 && b.handsLeft === 0) return { kind: 'tie' }
		return { kind: 'continue' }
	}

	const leader = scores > 0 ? a : b
	const trailingPlayer = scores > 0 ? b : a
	// Even an exhausted leader must wait while the other player can catch up.
	if (trailingPlayer.handsLeft > 0) return { kind: 'continue' }

	const loser = trailingPlayer.id
	if (trailingPlayer.lives === undefined) return { kind: 'lose-life', loser }
	const livesLeft = trailingPlayer.lives - 1
	if (livesLeft === 0) {
		return { kind: 'match-over', loser, livesLeft, winner: leader.id }
	}
	return { kind: 'lose-life', loser, livesLeft }
}
