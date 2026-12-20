import { describe, expect, it } from 'vitest'
import { decideRound } from './rules'

const a = (score: string, handsLeft: number, lives?: number) => ({
	id: 'A',
	score,
	handsLeft,
	lives,
})
const b = (score: string, handsLeft: number, lives?: number) => ({
	id: 'B',
	score,
	handsLeft,
	lives,
})

describe('standard 1v1', () => {
	it('[round.play] continues while both players can still play', () => {
		expect(decideRound(a('700', 1), b('10', 2))).toEqual({ kind: 'continue' })
	})

	it('[round.chase] waits for the last hand, even if the leader has finished', () => {
		expect(decideRound(a('94', 1), b('4428', 0))).toEqual({ kind: 'continue' })
		expect(decideRound(a('6694', 0), b('4428', 0))).toEqual({
			kind: 'lose-life',
			loser: 'B',
		})
	})

	it('[round.tie] on level scores, waits for both to finish and takes no lives', () => {
		expect(decideRound(a('50', 0), b('50', 1))).toEqual({ kind: 'continue' })
		expect(decideRound(a('50', 1), b('50', 0))).toEqual({ kind: 'continue' })
		expect(decideRound(a('50', 0, 1), b('50', 0, 1))).toEqual({ kind: 'tie' })
	})

	it('[round.loss] costs one life as soon as the trailing player runs out of hands', () => {
		expect(decideRound(a('90', 0, 3), b('100', 2, 1))).toEqual({
			kind: 'lose-life',
			loser: 'A',
			livesLeft: 2,
		})
	})

	it('[round.match] taking the last life ends the match', () => {
		expect(decideRound(a('20,2', 2, 3), b('100,1', 0, 1))).toEqual({
			kind: 'match-over',
			loser: 'B',
			livesLeft: 0,
			winner: 'A',
		})
	})

	it('[round.score] compares score text by value, not spelling', () => {
		expect(decideRound(a('2,1', 0), b('100', 0))).toEqual({ kind: 'tie' })
		expect(() => decideRound(a('oops', 0), b('0', 0))).toThrow()
	})
})
