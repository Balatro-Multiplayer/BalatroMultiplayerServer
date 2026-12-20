import { describe, expect, it } from 'vitest'
import { checkMap } from './pvp-map.mjs'

const row = (id, level) => `| ${id} | ${level} | Rule | Lua reference |\n`
const example = (id, file = 'rules', state = 'passed') => ({
	name: `[${id}] example`,
	module: { moduleId: `${file}.test.ts` },
	result: () => ({ state }),
})

describe('1v1 rule map', () => {
	it('counts decisions once, not tests, and allows new gaps', () => {
		const map = row('a', 'shadow') + row('b', 'model') + row('c', 'next')
		const tests = [
			example('a'),
			example('a'),
			example('a', 'shadow'),
			example('b'),
		]
		expect(checkMap(map, tests, row('a', 'model'))).toContain(
			'2/3 modeled, 1/3 shadow-checked',
		)
	})

	it('does not allow a new rule to hide a deletion or a downgrade', () => {
		const before = row('a', 'shadow')
		const added = row('b', 'shadow')
		const tests = [example('b'), example('b', 'shadow')]
		expect(() => checkMap(added, tests, before)).toThrow('remove or demote a')
		expect(() =>
			checkMap(added + row('a', 'model'), [...tests, example('a')], before),
		).toThrow('remove or demote a')
	})

	it('requires passing examples for both levels', () => {
		const map = row('a', 'shadow')
		expect(() => checkMap(map, [example('a')])).toThrow('tests show model')
		expect(() => checkMap(map, [example('a', 'shadow')])).toThrow(
			'pure example',
		)
		expect(() => checkMap(map, [example('a', 'rules', 'skipped')])).toThrow(
			'did not pass',
		)
		expect(() => checkMap(map, [example('unknown')])).toThrow(
			'Unknown PvP rule',
		)
		expect(() => checkMap(map + map, [])).toThrow('duplicate')
	})
})
