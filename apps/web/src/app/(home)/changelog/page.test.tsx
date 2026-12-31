import { test } from 'bun:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import ChangelogPage from './page'

const PULL = 'https://github.com/Balatro-Multiplayer/BalatroMultiplayerPvP/pull'

const release = (tag_name: string, body: string, prerelease = false) => ({
  tag_name,
  html_url: `https://github.com/Balatro-Multiplayer/BalatroMultiplayerPvP/releases/tag/${tag_name}`,
  published_at: '2026-12-07T12:00:00Z',
  prerelease,
  body,
})

// The page as it looks when GitHub gives this answer.
async function render(answer: () => Promise<Response>) {
  const nativeFetch = globalThis.fetch
  globalThis.fetch = answer as typeof fetch
  try {
    return renderToStaticMarkup(await ChangelogPage())
  } finally {
    globalThis.fetch = nativeFetch
  }
}

test('lists the releases without the prereleases', async () => {
  const html = await render(async () =>
    Response.json([
      release('v1.1.0-pre1', '- Half a feature', true),
      release('v1.0.9', '- Fixed a softlock'),
    ])
  )
  assert.ok(html.includes('Fixed a softlock'))
  assert.ok(!html.includes('Half a feature'))
})

test('drops a heading that repeats the version and shortens pull request links', async () => {
  const html = await render(async () =>
    Response.json([
      release(
        'v1.0.9',
        `## MultiplayerPvP 1.0.9\n\n- A fix in ${PULL}/12\n- Another in [#13](${PULL}/13)`
      ),
    ])
  )
  assert.ok(!html.includes('MultiplayerPvP 1.0.9'))
  assert.ok(html.includes(`<a href="${PULL}/12">#12</a>`))
  assert.ok(html.includes(`<a href="${PULL}/13">#13</a>`))
})

test('sends you to GitHub when the releases cannot be loaded', async () => {
  const offline = async () => {
    throw new TypeError('fetch failed')
  }
  const refused = async () =>
    Response.json({ message: 'API rate limit exceeded' }, { status: 403 })

  for (const answer of [offline, refused])
    assert.ok((await render(answer)).includes('could not be loaded right now'))
})
