// Test tooling only. The table is both the designer's inventory and the
// minimum evidence each rule must retain. Never count unrelated green tests.
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'

const levels = ['next', 'model', 'shadow']

function inventory(markdown) {
	const rules = new Map()
	for (const line of markdown.split('\n')) {
		if (
			!line.startsWith('|') ||
			line.startsWith('| ID ') ||
			line.startsWith('|---')
		)
			continue
		const [, id, level, rule, source] = line.split('|').map((s) => s.trim())
		if (!id || !levels.includes(level) || !rule || !source || rules.has(id))
			throw new Error(`Invalid or duplicate PvP rule: ${line}`)
		rules.set(id, level)
	}
	if (!rules.size) throw new Error('Empty PvP rule inventory')
	return rules
}

export function checkMap(markdown, tests, previous) {
	const rules = inventory(markdown)
	if (previous) {
		for (const [id, floor] of inventory(previous)) {
			if (levels.indexOf(rules.get(id)) < levels.indexOf(floor))
				throw new Error(`Cannot remove or demote ${id} (was ${floor})`)
		}
	}

	const model = new Set()
	const shadow = new Set()
	for (const test of tests) {
		const id = /^\[([^\]]+)\]/.exec(test.name)?.[1]
		if (!id) continue
		if (!rules.has(id)) throw new Error(`Unknown PvP rule: ${id}`)
		if (test.result().state !== 'passed')
			throw new Error(`Example did not pass: ${test.name}`)
		const examples =
			basename(test.module.moduleId) === 'shadow.test.ts' ? shadow : model
		examples.add(id)
	}

	const gaps = []
	const modelOnly = []
	for (const [id, level] of rules) {
		if (shadow.has(id) && !model.has(id))
			throw new Error(`${id} needs a pure example`)
		const actual = shadow.has(id) ? 'shadow' : model.has(id) ? 'model' : 'next'
		if (actual !== level)
			throw new Error(`${id}: RULES.md says ${level}, tests show ${actual}`)
		if (level === 'next') gaps.push(id)
		if (level === 'model') modelOnly.push(id)
	}
	return [
		`Standard 1v1: ${model.size}/${rules.size} modeled, ${shadow.size}/${rules.size} shadow-checked`,
		`Model only: ${modelOnly.join(', ') || 'none'}`,
		`Next: ${gaps.join(', ') || 'none'}`,
	].join('\n')
}

export default class PvpMap {
	onTestRunEnd(modules) {
		const map = readFileSync(
			new URL('../src/pvp/RULES.md', import.meta.url),
			'utf8',
		)
		const base = process.env.PVP_MAP_BASE
		const tests = modules.flatMap((m) => [...m.children.allTests()])
		console.log(checkMap(map, tests, base && readFileSync(base, 'utf8')))
	}
}
