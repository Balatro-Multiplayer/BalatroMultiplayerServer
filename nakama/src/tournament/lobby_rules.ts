// What the host of a tournament lobby may set. The host's game applies the
// round's settings (PvP pvp_api/tournament/play.lua apply_round) and every
// client follows the lobby's metadata, so without these checks a modified
// host could hand both players another ruleset, stake or deck pool. The
// round comes from the tournament module (TournamentLobbyRef.round), never
// from the metadata the host can write:
//   metadata   `tournament` is the server's (clients read the round from it);
//              ruleset and queue_mode are the round's; a locked round's stake
//              is its stake; a Cocktail mix is one the round names
//   start      a locked round's stake, the round's game mode
//   Draft      only a ban-and-pick round drafts, and only from its pool
// A deck chosen by name (metadata `deck`) isn't checked: the server has no
// deck names. Pure.
import type { CocktailRecipe, LobbyRound } from './model'

export const TOURNAMENT_SETTINGS_REFUSAL = 'tournament_settings'

// model.ts COCKTAIL_DECK. Not imported: the lobby code would then pull the
// whole tournament model in ahead of itself.
const COCKTAIL_DECK = 'b_mp_cocktail'

function isPlainObject(value: unknown): value is { [key: string]: unknown } {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// The one stake a round plays: a locked deck's, or a pool of one deck (or
// Cocktail) and one stake (PvP plays that like a locked deck). null when a
// Draft picks it, or the round leaves it to the lobby.
export function lockedStake(round: LobbyRound): number | null {
	const deck = round.deck
	if (!deck) return null
	if (deck.kind === 'locked') return deck.stake
	const items = deck.decks.length + (deck.cocktails ? deck.cocktails.length : 0)
	return items === 1 && deck.stakes.length === 1 ? deck.stakes[0] : null
}

// The Cocktail mixes the round allows (a locked Cocktail's, or the pool's).
function allowedRecipes(round: LobbyRound): CocktailRecipe[] {
	const deck = round.deck
	if (!deck) return []
	if (deck.kind === 'locked') return deck.cocktail ? [deck.cocktail] : []
	return deck.cocktails || []
}

function sameDecks(a: unknown, b: string[]): boolean {
	return Array.isArray(a) && a.length === b.length && a.every((d, i) => d === b[i])
}

// A metadata patch from the host; null when allowed.
// Nothing in it: Lua sends an empty table as [] or {}.
function isEmpty(value: unknown): boolean {
	if (value === undefined || value === null || value === false) return true
	if (Array.isArray(value)) return value.length === 0
	return isPlainObject(value) && Object.keys(value).length === 0
}

// PvP's host changes to a ruleset (metadata.custom: { options, layers }). A
// tournament round plays its ruleset as it is.
function hasCustom(custom: unknown): boolean {
	if (isEmpty(custom)) return false
	if (!isPlainObject(custom)) return true
	for (const key of Object.keys(custom)) {
		if (!isEmpty(custom[key])) return true
	}
	return false
}

export function metadataRefusal(round: LobbyRound | undefined, patch: { [key: string]: unknown }): string | null {
	if (patch.tournament !== undefined) return 'The tournament settings are set by the server'
	if (hasCustom(patch.custom)) return 'This round plays its ruleset unchanged'
	if (!round) return null
	if (patch.ruleset !== undefined && patch.ruleset !== round.ruleset) return `This round plays ${round.ruleset}`
	if (patch.queue_mode !== undefined && patch.queue_mode !== round.gameMode) return `This round plays ${round.gameMode}`
	const stake = lockedStake(round)
	if (stake !== null && patch.stake !== undefined && Number(patch.stake) !== stake) return `This round plays stake ${stake}`
	const recipe = patch.cocktail_recipe
	// Lua's nil and false both clear it.
	if (recipe !== undefined && recipe !== null && recipe !== false) {
		const decks = isPlainObject(recipe) ? recipe.decks : undefined
		const deck = round.deck
		// A round that leaves the deck to the lobby leaves its Cocktail too.
		if (deck && !allowedRecipes(round).some((r) => sameDecks(decks, r.decks))) return 'This round has no such Cocktail'
	}
	return null
}

// The host's start of a game (mpapi_start_game); null when allowed.
export function startRefusal(round: LobbyRound | undefined, stake: number | null, options: unknown): string | null {
	if (!round) return null
	const locked = lockedStake(round)
	if (locked !== null && stake !== locked) return TOURNAMENT_SETTINGS_REFUSAL
	const mode = isPlainObject(options) ? options.queue_mode : undefined
	if (mode !== undefined && mode !== round.gameMode) return TOURNAMENT_SETTINGS_REFUSAL
	return null
}

// The host's Draft candidates (mpapi_setup_draft): MPAPI's ban-pick sends
// each tile as { key: its id, art: the deck key, stake, cocktail? } (PvP's
// pool Cocktail is art b_mp_cocktail with its place in the round's list,
// from 1). Null when allowed.
export function draftRefusal(round: LobbyRound | undefined, candidates: { [key: string]: unknown }[]): string | null {
	if (!round || !round.deck) return null
	const deck = round.deck
	// A locked deck, or a pool of one tile, has no Draft.
	if (deck.kind !== 'draft' || lockedStake(round) !== null) return TOURNAMENT_SETTINGS_REFUSAL
	const cocktails = deck.cocktails ? deck.cocktails.length : 0
	for (const c of candidates) {
		if (typeof c.stake !== 'number' || deck.stakes.indexOf(c.stake) === -1) return TOURNAMENT_SETTINGS_REFUSAL
		const art = c.art
		if (art === COCKTAIL_DECK) {
			const i = c.cocktail
			if (typeof i !== 'number' || i % 1 !== 0 || i < 1 || i > cocktails) return TOURNAMENT_SETTINGS_REFUSAL
		} else if (typeof art !== 'string' || deck.decks.indexOf(art) === -1) {
			return TOURNAMENT_SETTINGS_REFUSAL
		}
	}
	return null
}
