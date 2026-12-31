import { expect, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { RULESETS, type RulesetId, SECTIONS } from '../data'
import RulesPage from './page'

const PUBLIC = join(import.meta.dirname, '../../../../../public')

// The names of a ruleset's entries, section by section: what data.ts says ...
const marked = (id: RulesetId) =>
  SECTIONS.map(({ entries, rulesets }) =>
    entries
      .filter((entry) => (entry.rulesets ?? rulesets ?? [id]).includes(id))
      .map(({ name }) => renderToStaticMarkup(name))
  ).filter((names) => names.length > 0)

// ... and what its page shows.
async function shown(id: RulesetId) {
  const params = Promise.resolve({ ruleset: [id] })
  const html = renderToStaticMarkup(await RulesPage({ params }))
  return html
    .split('<section')
    .slice(1)
    .map((section) =>
      [...section.matchAll(/<h3[^>]*>(.*?)<\/h3>/g)].map(([, name]) => name)
    )
}

for (const { id } of RULESETS) {
  test(`/rules/${id} shows every entry marked with it and no others`, async () => {
    expect(await shown(id)).toEqual(marked(id))
  })

  test(`/rules/${id} has no rule in two versions`, () => {
    for (const names of marked(id)) expect(names).toEqual([...new Set(names)])
  })
}

test('every picture exists, in the same upper and lower case', () => {
  const pictures = SECTIONS.flatMap(({ entries }) =>
    entries.flatMap(({ image }) => (image ? [join(PUBLIC, image)] : []))
  )
  expect(
    pictures.filter(
      (path) => !readdirSync(dirname(path)).includes(basename(path))
    )
  ).toEqual([])
})
