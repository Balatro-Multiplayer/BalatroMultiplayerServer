import Image from 'next/image'
import Link from 'next/link'
import { Badge } from '@/components/ui/badge'
import { createMetadata } from '@/lib/metadata'
import { cn } from '@/lib/utils'
import {
  type Entry,
  MOD_VERSION,
  RULESETS,
  type RulesetId,
  SECTIONS,
  type Section,
} from '../data'

interface Props {
  params: Promise<{ ruleset?: string[] }>
}

// /rules shows every ruleset, /rules/<id> only what holds for that one.
export const dynamicParams = false

export function generateStaticParams() {
  return [{ ruleset: [] }, ...RULESETS.map(({ id }) => ({ ruleset: [id] }))]
}

async function findRuleset({ params }: Props) {
  const { ruleset } = await params
  return RULESETS.find(({ id }) => id === ruleset?.[0])
}

export async function generateMetadata(props: Props) {
  const ruleset = await findRuleset(props)
  return createMetadata({
    title: ruleset ? `${ruleset.name} Rules` : 'Rules',
    description:
      ruleset?.description ??
      'How a Balatro Multiplayer match works, and every Joker, card, deck and stake that differs from the base game.',
    path: ruleset ? `/rules/${ruleset.id}` : '/rules',
  })
}

export default async function RulesPage(props: Props) {
  const ruleset = await findRuleset(props)
  const holds = (item: { rulesets?: readonly RulesetId[] }) =>
    !(ruleset && item.rulesets) || item.rulesets.includes(ruleset.id)
  const sections = SECTIONS.filter(holds).map((section) => ({
    ...section,
    entries: section.entries.filter(holds),
  }))

  return (
    <div className='mx-auto flex w-[calc(100%-1rem)] max-w-fd-container flex-1 flex-col py-8'>
      <div className='mb-8 text-center'>
        <h1 className='font-bold text-4xl tracking-tight'>
          {ruleset ? `${ruleset.name} Rules` : 'Rules'}
        </h1>
        <p className='mx-auto mt-4 max-w-2xl text-lg text-muted-foreground'>
          {ruleset?.description ??
            'What Multiplayer changes compared to the base game. Pick a ruleset to see only its rules.'}
        </p>
        <p className='mt-2 text-muted-foreground text-sm'>
          Mod version {MOD_VERSION}. Later changes are in the{' '}
          <Link href='/changelog' className='underline'>
            changelog
          </Link>
          .
        </p>
      </div>

      <nav
        aria-label='Rulesets'
        className='mb-6 flex flex-wrap justify-center gap-2'
      >
        <RulesetLink href='/rules' active={!ruleset}>
          All
        </RulesetLink>
        {RULESETS.map(({ id, name }) => (
          <RulesetLink
            key={id}
            href={`/rules/${id}`}
            active={id === ruleset?.id}
          >
            {name}
          </RulesetLink>
        ))}
      </nav>

      <nav
        aria-label='Sections'
        className='mb-10 flex flex-wrap justify-center gap-x-4 gap-y-2 text-muted-foreground text-sm'
      >
        {sections.map(({ id, title }) => (
          <a key={id} href={`#${id}`} className='hover:underline'>
            {title}
          </a>
        ))}
      </nav>

      <div className='flex flex-col gap-12'>
        {!ruleset && (
          <RulesSection
            section={{
              id: 'rulesets',
              title: 'Rulesets',
              entries: RULESETS.map(({ name, description }) => ({
                name,
                text: description,
              })),
            }}
          />
        )}
        {sections.map((section) => (
          <RulesSection
            key={section.id}
            section={section}
            showRulesets={!ruleset}
          />
        ))}
      </div>
    </div>
  )
}

function RulesetLink({
  href,
  active,
  children,
}: {
  href: string
  active: boolean
  children: string
}) {
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'rounded-md border px-4 py-2 font-bold font-pixel text-base transition-colors',
        active
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-border bg-muted text-muted-foreground hover:bg-accent'
      )}
    >
      {children}
    </Link>
  )
}

function RulesSection({
  section,
  showRulesets = false,
}: {
  section: Section
  showRulesets?: boolean
}) {
  const hasText = section.entries.some(({ text }) => text)

  return (
    <section id={section.id} className='scroll-mt-20'>
      <div className='flex flex-wrap items-center gap-x-3 gap-y-2'>
        <h2 className='font-bold text-2xl tracking-tight'>{section.title}</h2>
        {showRulesets && <RulesetBadges rulesets={section.rulesets} />}
      </div>
      {section.intro && (
        <p className='mt-2 max-w-3xl text-muted-foreground'>{section.intro}</p>
      )}
      <ul
        className={cn(
          'mt-4 grid gap-3',
          hasText
            ? 'md:grid-cols-2'
            : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5'
        )}
      >
        {section.entries.map((entry) => (
          <RulesEntry
            key={entry.text ?? entry.name}
            entry={entry}
            showRulesets={showRulesets}
          />
        ))}
      </ul>
    </section>
  )
}

function RulesEntry({
  entry,
  showRulesets,
}: {
  entry: Entry
  showRulesets: boolean
}) {
  return (
    <li className='flex gap-3 rounded-lg border bg-card p-3 sm:gap-4 sm:p-4'>
      {entry.image && (
        <Image
          src={entry.image}
          alt=''
          width={142}
          height={190}
          className='h-auto w-12 shrink-0 self-start sm:w-16'
        />
      )}
      <div className='flex min-w-0 flex-col gap-1.5'>
        <div>
          <h3 className='font-semibold'>{entry.name}</h3>
          {entry.kind && (
            <p className='text-muted-foreground text-sm'>{entry.kind}</p>
          )}
        </div>
        {entry.base && (
          <p className='text-muted-foreground text-sm'>
            Base game: {entry.base}
          </p>
        )}
        {entry.text && (
          <p className='text-sm'>
            {entry.base && 'Multiplayer: '}
            <GameText text={entry.text} />
          </p>
        )}
        {showRulesets && entry.rulesets && (
          <div className='flex flex-wrap gap-1'>
            <RulesetBadges rulesets={entry.rulesets} />
          </div>
        )}
      </div>
    </li>
  )
}

function RulesetBadges({ rulesets }: { rulesets?: readonly RulesetId[] }) {
  if (!rulesets) return <Badge variant='secondary'>All rulesets</Badge>
  return RULESETS.filter(({ id }) => rulesets.includes(id)).map(
    ({ id, name }) => (
      <Badge key={id} variant='secondary'>
        {name}
      </Badge>
    )
  )
}

// Mult, money and chances in the colours the game gives them.
function GameText({ text }: { text: string }) {
  return text
    .split(/(X[\d.]+ Mult|\+\d+ Mult|\$\d+|\d+ in \d+)/)
    .map((part, i) => {
      if (i % 2 === 0) return part
      const colour = part.endsWith('Mult')
        ? 'text-bal-red'
        : part.startsWith('$')
          ? 'text-bal-money'
          : 'text-bal-green'
      return (
        // biome-ignore lint/suspicious/noArrayIndexKey: ordered, static
        <span key={i} className={colour}>
          {part}
        </span>
      )
    })
}
