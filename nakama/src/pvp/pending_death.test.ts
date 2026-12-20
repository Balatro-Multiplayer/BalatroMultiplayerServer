import { describe, expect, it } from 'vitest'
import { failBlind } from './lives'
import {
	blindKey,
	decidePendingDeath,
	recordBlindResult,
} from './pending_death'

const big = blindKey(3, 'Big')
const pending = { playerId: 'A', blindKey: big }
const opponent = { id: 'B', lives: 2, present: true, results: {} }
const opponentWins = { kind: 'win', winner: 'B' }
const draw = { kind: 'draw' }

describe('last life lost on the ante 3 Big Blind', () => {
	it('[blind.final] beating a failed blind later cannot erase the failure', () => {
		const failed = recordBlindResult({}, big, 'failed')
		const replayed = recordBlindResult(failed, big, 'beaten')
		expect(replayed[big]).toBe('failed')
		const out = { ...opponent, results: replayed, lives: 0 }
		expect(decidePendingDeath(pending, out)).toEqual(draw)
	})

	it('[death.wait] waits for the same blind in the same ante', () => {
		const waiting = { kind: 'pending' }
		const earlier = recordBlindResult({}, blindKey(2, 'Big'), 'beaten')
		const results = recordBlindResult(earlier, blindKey(3, 'Small'), 'beaten')
		const afterBig = { ...opponent, results: earlier }
		const afterSmall = { ...opponent, results }
		expect(decidePendingDeath(pending, opponent)).toEqual(waiting)
		expect(decidePendingDeath(pending, afterBig)).toEqual(waiting)
		expect(decidePendingDeath(pending, afterSmall)).toEqual(waiting)
	})

	it('[death.beaten] beating or skipping wins even if the opponent later dies or leaves', () => {
		// The client reports both a skip and a victory as beaten.
		const results = recordBlindResult({}, big, 'beaten')
		const passed = { ...opponent, results }
		const diedLater = { ...passed, lives: 0 }
		const leftLater = { ...passed, present: false }
		expect(decidePendingDeath(pending, passed)).toEqual(opponentWins)
		expect(decidePendingDeath(pending, diedLater)).toEqual(opponentWins)
		expect(decidePendingDeath(pending, leftLater)).toEqual(opponentWins)
	})

	it('[death.survive] failing with a life left wins even if the opponent then leaves', () => {
		const results = recordBlindResult({}, big, 'failed')
		const { lives } = failBlind({ lives: 2, guarded: false }, true)
		const survivor = { ...opponent, results, lives }
		const leftLater = { ...survivor, present: false }
		expect(decidePendingDeath(pending, survivor)).toEqual(opponentWins)
		expect(decidePendingDeath(pending, leftLater)).toEqual(opponentWins)
	})

	it('[death.draw] without a beaten result, losing the last life here or elsewhere draws', () => {
		const { lives } = failBlind({ lives: 1, guarded: false }, true)
		const out = { ...opponent, lives }
		const results = recordBlindResult({}, big, 'failed')
		const leftLater = { ...out, present: false }
		expect(decidePendingDeath(pending, { ...out, results })).toEqual(draw)
		expect(decidePendingDeath(pending, out)).toEqual(draw)
		expect(decidePendingDeath(pending, leftLater)).toEqual(draw)
	})

	it('[death.leave] only the opponent leaving before a result forfeits', () => {
		function withPlayers(...present: string[]) {
			return decidePendingDeath(pending, {
				...opponent,
				present: present.includes(opponent.id),
			})
		}
		expect(withPlayers('B')).toEqual({ kind: 'pending' })
		expect(withPlayers('A')).toEqual({ kind: 'win', winner: 'A' })
	})
})
