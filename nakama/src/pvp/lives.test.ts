import { describe, expect, it } from 'vitest'
import { expireAnteTimer, expirePvpTimer, failBlind, newRound } from './lives'
import { decideRound } from './rules'

describe('non-PvP blinds', () => {
	it('[blind.loss] a failed blind costs a life only with death_on_round_loss', () => {
		const start = { lives: 3, guarded: false }
		expect(failBlind(start, true)).toEqual({ lives: 2, guarded: true })
		expect(failBlind(start, false)).toEqual({ lives: 3, guarded: false })
	})

	it('[blind.guard] reporting the same failure twice costs just one life', () => {
		const failed = failBlind({ lives: 3, guarded: false }, true)
		expect(failBlind(failed, true)).toEqual({ lives: 2, guarded: true })
	})

	it('[blind.rearm] failing again in a new round costs another life', () => {
		const failed = failBlind({ lives: 3, guarded: false }, true)
		const next = newRound(failed)
		expect(next).toEqual({ lives: 2, guarded: false })
		expect(failBlind(next, true)).toEqual({ lives: 1, guarded: true })
	})
})

describe('timers', () => {
	it('[timer.ante] every expiry costs a life independently of the blind guard', () => {
		const start = { lives: 3, guarded: false }
		const expired = expireAnteTimer(start)
		expect(expired).toEqual({ lives: 2, guarded: false })
		expect(failBlind(expired, true)).toEqual({ lives: 1, guarded: true })

		const failed = failBlind(start, true)
		const expiredAfterFailure = expireAnteTimer(failed)
		expect(expiredAfterFailure).toEqual({ lives: 1, guarded: true })
		const out = expireAnteTimer(expiredAfterFailure)
		expect(out).toEqual({ lives: 0, guarded: true })
		expect(expireAnteTimer(out).lives).toBe(0)
		expect(failBlind(newRound(out), true)).toEqual({ lives: 0, guarded: false })
	})

	it('[timer.pvp] expiry costs one hand, not a life or an automatic loss', () => {
		expect(expirePvpTimer(3)).toBe(2)
		expect(expirePvpTimer(0)).toBe(0)

		const a = { id: 'A', score: '90', handsLeft: expirePvpTimer(1), lives: 3 }
		const b = { id: 'B', score: '80', handsLeft: 2 }
		expect(a.handsLeft).toBe(0)
		expect(decideRound(a, b)).toEqual({ kind: 'continue' })
		expect(decideRound(a, { ...b, score: '100' })).toEqual({
			kind: 'lose-life',
			loser: 'A',
			livesLeft: 2,
		})
	})
})
