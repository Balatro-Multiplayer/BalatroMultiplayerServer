import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { createMetadata } from '@/lib/metadata'
import { formatDate } from '@/lib/utils'

export const metadata = createMetadata({
  title: 'Changelog',
  description: 'What changed in each version of the Balatro Multiplayer mod.',
  path: '/changelog',
})

// Rendered per request, so a build needs no network. The release list itself is
// cached: GitHub gets one request an hour, and the last list stays if it fails.
export const dynamic = 'force-dynamic'

const RELEASES_URL =
  'https://github.com/Balatro-Multiplayer/BalatroMultiplayerPvP/releases'
const RELEASES_API =
  'https://api.github.com/repos/Balatro-Multiplayer/BalatroMultiplayerPvP/releases?per_page=100'

interface Release {
  tag_name: string
  html_url: string
  published_at: string
  prerelease: boolean
  body: string | null
}

async function getReleases(): Promise<Release[]> {
  try {
    const res = await fetch(RELEASES_API, {
      headers: { Accept: 'application/vnd.github+json' },
      next: { revalidate: 3600 },
    })
    if (!res.ok) return []
    const releases: Release[] = await res.json()
    return releases.filter(({ prerelease }) => !prerelease)
  } catch {
    return []
  }
}

// Drops a first heading that only repeats the version, and shows the address of
// a pull request as its number, like GitHub does.
const tidy = (notes: string) =>
  notes
    .replace(/^#+ .*\d+\.\d+\.\d+\s*\n/, '')
    .replace(
      /(?<!\()https:\/\/github\.com\/[\w-]+\/[\w-]+\/pull\/(\d+)/g,
      '[#$1]($&)'
    )

export default async function ChangelogPage() {
  const releases = await getReleases()

  return (
    <div className='mx-auto flex w-[calc(100%-1rem)] max-w-fd-container flex-1 flex-col py-8'>
      <div className='mb-10 text-center'>
        <h1 className='font-bold text-4xl tracking-tight'>Changelog</h1>
        <p className='mt-4 text-lg text-muted-foreground'>
          What changed in each version of the mod, from its{' '}
          <a href={RELEASES_URL} className='underline'>
            releases on GitHub
          </a>
        </p>
      </div>

      <div className='mx-auto flex w-full max-w-3xl flex-col gap-4'>
        {releases.length === 0 && (
          <p className='text-center text-muted-foreground'>
            The release notes could not be loaded right now. You can read them
            on GitHub.
          </p>
        )}
        {releases.map((release) => (
          <article
            key={release.tag_name}
            id={release.tag_name}
            className='scroll-mt-20 rounded-lg border bg-card p-4 sm:p-6'
          >
            <div className='mb-3 flex flex-wrap items-baseline justify-between gap-x-4'>
              <h2 className='font-bold text-2xl tracking-tight'>
                <a href={release.html_url} className='hover:underline'>
                  {release.tag_name.replace(/^v/, '')}
                </a>
              </h2>
              <time
                dateTime={release.published_at}
                className='text-muted-foreground text-sm'
              >
                {formatDate(release.published_at)}
              </time>
            </div>
            <div className='prose prose-invert prose-sm wrap-anywhere max-w-none'>
              <Markdown
                remarkPlugins={[remarkGfm]}
                components={{ h1: 'h3', h2: 'h3' }}
              >
                {tidy(release.body ?? '')}
              </Markdown>
            </div>
          </article>
        ))}
      </div>
    </div>
  )
}
