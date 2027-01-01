// What the mod changes compared to the base game, ruleset by ruleset. The rules
// pages only lay this out: for a new mod version, edit the entries here and then
// raise MOD_VERSION.
//
// Taken from the code of MultiplayerPvP 1.0.9, compared with Balatro 1.0.1o.
export const MOD_VERSION = '1.0.9'

export type RulesetId =
  | 'vanilla'
  | 'balanced'
  | 'expanded'
  | 'majorleague'
  | 'smallworld'

export interface Ruleset {
  id: RulesetId
  name: string
  description: string
}

export interface Entry {
  /** In-game key for a specific object, using the Multiplayer version for reworks. */
  key?: string
  name: string
  /** What sort of card it is, with its rarity and price. */
  kind?: string
  image?: string
  /** What the card does in the base game, when the mod changes it. */
  base?: string
  text?: string
  /** Left out: every ruleset its section holds for. */
  rulesets?: readonly RulesetId[]
}

export interface Section {
  id: string
  title: string
  intro?: string
  /** Left out: every ruleset. */
  rulesets?: readonly RulesetId[]
  entries: readonly Entry[]
}

export const RULESETS: readonly Ruleset[] = [
  {
    id: 'vanilla',
    name: 'Vanilla',
    description:
      "The base game's cards minus a few banned ones, with no Multiplayer cards and no balance changes.",
  },
  {
    id: 'balanced',
    name: 'Balanced',
    description:
      'Close to the base game: Hanging Chad, Bloodstone and Glass Cards are reworked, and Justice is banned.',
  },
  {
    id: 'expanded',
    name: 'Expanded',
    description:
      'Balanced, plus four more reworked cards, six Multiplayer Jokers, Asteroid and three Multiplayer decks in the draft.',
  },
  {
    id: 'majorleague',
    name: 'Major League',
    description:
      "Called MLBa in Ranked, and only played in matchmaking. The base game's cards with a longer timer, no score preview and a reworked Bloodstone.",
  },
  {
    id: 'smallworld',
    name: 'Small World',
    description:
      "Expanded's cards, but a random 75% of them are banned each game.",
  },
]

// The rulesets a private lobby or a practice run can use.
const NOT_MAJOR_LEAGUE = [
  'vanilla',
  'balanced',
  'expanded',
  'smallworld',
] as const
const REBALANCED = ['balanced', 'expanded', 'smallworld'] as const
const MULTIPLAYER_CONTENT = ['expanded', 'smallworld'] as const

export const SECTIONS: readonly Section[] = [
  {
    id: 'match',
    title: 'How a match works',
    intro:
      'These are the settings in matchmaking. The host of a private lobby can change most of them.',
    entries: [
      {
        name: 'Same start',
        text: 'Everyone plays the same deck, stake and seed.',
      },
      {
        name: 'Ruleset',
        text: 'Ranked has a queue for every ruleset. In Casual, Small World has its own queue. In the other modes the players vote on the ruleset, and one of their votes is drawn at random.',
      },
      {
        name: 'Draft',
        text: 'A 1v1 in matchmaking starts from 9 pairs of a deck and a stake. One player bans 1, the other bans 3, the first bans 3 more, and the other picks from the last 2. In Battle Royale and Teams, the players ban in turn until one pair is left. Casual Small World with more than two players has no draft.',
      },
      {
        name: 'Draft pool',
        text: 'All 15 decks and all 8 stakes of the base game.',
        rulesets: ['vanilla', 'balanced', 'majorleague'],
      },
      {
        name: 'Draft pool',
        text: 'All 15 decks of the base game plus Orange, Violet and Cocktail Deck, on White, Green, Black, Purple, Gold or Spectral+ Stake.',
        rulesets: MULTIPLAYER_CONTENT,
      },
      {
        name: 'Lives',
        text: 'You start with 4 lives. The match goes on, past Ante 8 if it has to, until only one player or team has lives left.',
      },
      {
        name: 'PvP Blind',
        text: 'From Ante 2 on, the Boss Blind is a PvP Blind against your opponent, called your Nemesis. The higher score wins and the other player loses a life. A tie costs nobody a life.',
      },
      {
        name: 'Start of the PvP Blind',
        text: 'It starts once everyone is ready. You cannot see the score of your Nemesis until you have played your first hand.',
      },
      {
        name: 'End of the PvP Blind',
        text: 'In a 1v1 it ends as soon as the player who is behind has no hands left, in every other mode once everyone is out of hands. Everyone gets its $5 reward, but unused hands pay nothing.',
      },
      {
        name: 'Missing a blind',
        text: 'Not reaching the score of any other blind costs you a life instead of ending the run. You still get the reward for that blind.',
      },
      {
        name: 'Last life',
        text: 'In a 1v1, if a blind other than the PvP Blind takes your last life, your Nemesis still has to get past that same blind. They win, unless it takes their last life too: then the match is a draw. A last life lost to the timer ends the match at once.',
      },
      {
        name: 'Comeback money',
        text: 'After losing a life you get $4 extra at the next cash out, or $2 on Purple Stake and above.',
        rulesets: NOT_MAJOR_LEAGUE,
      },
      {
        name: 'Comeback money',
        text: 'After losing a life you get $4 extra at the next cash out for every life you have lost so far.',
        rulesets: ['majorleague'],
      },
      {
        name: 'Timer',
        text: 'Once you are ready for the PvP Blind, you can start the timer of your Nemesis. It runs for 150 seconds, plus 60 for each blind you have skipped more than they have since the last PvP Blind. At zero they lose a life and it starts again at 150.',
        rulesets: NOT_MAJOR_LEAGUE,
      },
      {
        name: 'Timer',
        text: 'Once you are ready for the PvP Blind, you can start the timer of your Nemesis. It runs for 180 seconds, plus 60 for each blind you have skipped since the last PvP Blind, but they only see it once it is down to 180. At zero they lose a life and it starts again at 180.',
        rulesets: ['majorleague'],
      },
      {
        name: 'Timer in the PvP Blind',
        text: 'The player who is ahead can start a 60 second timer on the other. In a 1v1, the player who was ready first can also start it at equal scores. Each hand you play adds 10 seconds to yours. At zero you lose a hand, not a life, and get 10 seconds for the next one.',
        rulesets: ['balanced', 'expanded'],
      },
      {
        name: 'Score preview',
        text: 'Allowed, but off by default: turn on Enable Score Preview in the settings of the mod and restart the game. Outside the PvP Blind it takes 5 seconds to show.',
        rulesets: NOT_MAJOR_LEAGUE,
      },
      {
        name: 'Score preview',
        text: 'Off. The game also does not show you where your Nemesis is.',
        rulesets: ['majorleague'],
      },
      {
        name: 'Draw or new seed',
        text: 'If all players vote for it, the match ends in a draw. In the first 5 minutes they can also vote to restart on a new seed.',
      },
    ],
  },
  {
    id: 'the-order',
    title: 'The Order',
    intro:
      'Card rolls continue across Antes instead of restarting each Ante, and everyone has the same queues. Shops, rerolls and opened Booster Packs move you forward in yours, skipping a blind does not. Major League plays without The Order, only its Vouchers and The Idol follow it.',
    rulesets: ['balanced', 'expanded', 'majorleague', 'smallworld'],
    entries: [
      {
        name: 'Jokers',
        text: 'Each rarity has one queue. The shop, Buffoon Packs, Judgement, Wraith, Riff-Raff and the Uncommon, Rare and Top-up Tags all take their Jokers from it. From Black Stake on, Jokers with a sticker in the shop and in Buffoon Packs come from a second queue.',
        rulesets: REBALANCED,
      },
      {
        name: 'Tarot, Planet and Spectral Cards',
        text: 'Each type has one queue for Booster Packs and one for everything else.',
        rulesets: REBALANCED,
      },
      {
        name: 'Vouchers',
        text: 'All Vouchers come from one queue. A Voucher Tag moves you forward in it.',
      },
      {
        name: 'Shop and Booster Packs',
        text: 'What kind of card fills each shop slot and which Booster Packs are on offer also come from one queue each.',
        rulesets: REBALANCED,
      },
      {
        name: 'Drawing cards',
        text: 'The shuffle depends on the Ante and the blind. Players with the same deck draw the same cards on the same blind, whatever they played before.',
        rulesets: REBALANCED,
      },
      {
        name: 'The Idol',
        text: 'Every card in your deck has the same chance, but the roll goes through them from best to worst instead of in deck order. More copies count most; near copies, Red Seals, editions and Glass Cards count too.',
      },
      {
        name: 'Mail-In Rebate',
        text: 'Picks from your deck sorted by how many copies of each rank you have, not by deck order.',
        rulesets: REBALANCED,
      },
      {
        name: 'Random picks among your cards',
        text: 'Invisible Joker, Ankh, Hex, Immolate and the like only look at which cards you have, not at the order you got them in. Players with the same cards get the same pick, if they have used that effect equally often.',
        rulesets: REBALANCED,
      },
    ],
  },
  {
    id: 'banned',
    title: 'Banned cards',
    intro:
      'These never appear in a match. Only Manhunt in Expanded and Small World brings back Hieroglyph and Petroglyph.',
    entries: [
      {
        key: 'j_chicot',
        name: 'Chicot',
        kind: 'Joker',
        image: '/cards/j_chicot.png',
      },
      {
        key: 'j_luchador',
        name: 'Luchador',
        kind: 'Joker',
        image: '/cards/j_luchador.png',
      },
      {
        key: 'j_matador',
        name: 'Matador',
        kind: 'Joker',
        image: '/cards/j_matador.png',
      },
      {
        key: 'j_mr_bones',
        name: 'Mr. Bones',
        kind: 'Joker',
        image: '/cards/j_mr_bones.png',
      },
      {
        key: 'v_hieroglyph',
        name: 'Hieroglyph',
        kind: 'Voucher',
        image: '/cards/v_hieroglyph.png',
      },
      {
        key: 'v_petroglyph',
        name: 'Petroglyph',
        kind: 'Voucher',
        image: '/cards/v_petroglyph.png',
      },
      {
        key: 'v_directors_cut',
        name: "Director's Cut",
        kind: 'Voucher',
        image: '/cards/v_directors_cut.png',
      },
      {
        key: 'v_retcon',
        name: 'Retcon',
        kind: 'Voucher',
        image: '/cards/v_retcon.png',
      },
      {
        key: 'c_justice',
        name: 'Justice',
        kind: 'Tarot',
        image: '/cards/t_justice.png',
        rulesets: REBALANCED,
      },
      {
        key: 'j_mp_speedrun',
        name: 'SPEEDRUN',
        kind: 'Multiplayer Joker',
        image: '/cards/j_mp_speedrun.png',
        rulesets: MULTIPLAYER_CONTENT,
      },
      {
        key: 'j_mp_conjoined_joker',
        name: 'Conjoined Joker',
        kind: 'Multiplayer Joker',
        image: '/cards/j_mp_conjoined_joker.png',
        rulesets: MULTIPLAYER_CONTENT,
      },
      {
        key: 'j_mp_defensive_joker',
        name: 'Defensive Joker',
        kind: 'Multiplayer Joker',
        image: '/cards/j_mp_defensive_joker.png',
        rulesets: MULTIPLAYER_CONTENT,
      },
      { key: 'tag_boss', name: 'Boss Tag', kind: 'Tag' },
      { key: 'bl_wall', name: 'The Wall', kind: 'Boss Blind' },
      { key: 'bl_final_vessel', name: 'Violet Vessel', kind: 'Boss Blind' },
    ],
  },
  {
    id: 'reworked',
    title: 'Reworked cards',
    intro: 'In the game, these cards carry a Balanced sticker.',
    rulesets: ['balanced', 'expanded', 'majorleague', 'smallworld'],
    entries: [
      {
        key: 'j_mp_hanging_chad',
        name: 'Hanging Chad',
        kind: 'Common Joker, $4',
        image: '/cards/j_mp_hanging_chad.png',
        base: 'Retriggers the first scored card 2 additional times.',
        text: 'Retriggers the first and second scored card 1 additional time each.',
        rulesets: REBALANCED,
      },
      {
        key: 'j_mp_bloodstone',
        name: 'Bloodstone',
        kind: 'Uncommon Joker, $7',
        image: '/cards/j_mp_bloodstone.png',
        base: 'Scored Hearts have a 1 in 2 chance to give X1.5 Mult.',
        text: 'Same chance and Mult. In a PvP Blind, the rolls come from one list that both players share and that starts over with every hand.',
      },
      {
        key: 'm_glass',
        name: 'Glass Card',
        kind: 'Enhancement',
        image: '/cards/e_glass.png',
        base: 'X2 Mult, 1 in 4 chance to break.',
        text: 'X1.5 Mult, 1 in 4 chance to break.',
        rulesets: REBALANCED,
      },
      {
        key: 'j_mp_ticket',
        name: 'Golden Ticket',
        kind: 'Uncommon Joker, $6',
        image: '/cards/j_mp_ticket.png',
        base: 'Common, $5. Scored Gold Cards earn $4. Only appears with a Gold Card in your deck.',
        text: 'Uncommon, $6. Scored Gold Cards earn $4. Appears without a Gold Card in your deck too.',
        rulesets: MULTIPLAYER_CONTENT,
      },
      {
        key: 'j_mp_seltzer',
        name: 'Seltzer',
        kind: 'Uncommon Joker, $6',
        image: '/cards/j_mp_seltzer.png',
        base: 'Retriggers all played cards for the next 10 hands.',
        text: 'Retriggers all played cards for the next 8 hands.',
        rulesets: MULTIPLAYER_CONTENT,
      },
      {
        key: 'j_mp_turtle_bean',
        name: 'Turtle Bean',
        kind: 'Uncommon Joker, $6',
        image: '/cards/j_mp_turtle_bean.png',
        base: '+5 hand size, reduced by 1 every round.',
        text: '+4 hand size, reduced by 1 every round.',
        rulesets: MULTIPLAYER_CONTENT,
      },
      {
        key: 'c_mp_ouija_standard',
        name: 'Ouija',
        kind: 'Spectral, $4',
        image: '/cards/c_ouija.png',
        base: 'Converts all cards in hand to one random rank. -1 hand size.',
        text: 'Destroys 3 random cards in hand, then converts the rest to one random rank. Your hand size stays the same.',
        rulesets: MULTIPLAYER_CONTENT,
      },
    ],
  },
  {
    id: 'multiplayer-cards',
    title: 'Multiplayer cards',
    intro: 'New cards that only exist in the mod.',
    rulesets: MULTIPLAYER_CONTENT,
    entries: [
      {
        key: 'j_mp_lets_go_gambling',
        name: "Let's Go Gambling",
        kind: 'Uncommon Joker, $6',
        image: '/cards/j_mp_lets_go_gambling.png',
        text: '1 in 4 chance for X4 Mult and $10. In a PvP Blind, also a 1 in 4 chance to give your Nemesis $10.',
      },
      {
        key: 'j_mp_pacifist',
        name: 'Pacifist',
        kind: 'Common Joker, $4',
        image: '/cards/j_mp_pacifist.png',
        text: 'X10 Mult while not in a PvP Blind.',
      },
      {
        key: 'j_mp_penny_pincher',
        name: 'Penny Pincher',
        kind: 'Common Joker, $4',
        image: '/cards/j_mp_penny_pincher.png',
        text: 'At the end of the round, earn $1 for every $3 your Nemesis spent in the corresponding shop last Ante. Only appears after the first PvP Blind.',
      },
      {
        key: 'j_mp_pizza',
        name: 'Pizza',
        kind: 'Common Joker, $4',
        image: '/cards/j_mp_pizza.png',
        text: 'Eaten at the end of the next PvP Blind: +2 discards for you and +1 discard for your Nemesis for the whole next Ante.',
      },
      {
        key: 'j_mp_skip_off',
        name: 'Skip-Off',
        kind: 'Uncommon Joker, $5',
        image: '/cards/j_mp_skip_off.png',
        text: '+1 hand and +1 discard for every blind you have skipped more than your Nemesis.',
      },
      {
        key: 'j_mp_taxes',
        name: 'Taxes',
        kind: 'Common Joker, $5',
        image: '/cards/j_mp_taxes.png',
        text: 'Gains +4 Mult for every card your Nemesis sold since the last PvP Blind. Updates when you select the PvP Blind.',
      },
      {
        key: 'c_mp_asteroid',
        name: 'Asteroid',
        kind: 'Planet, $3',
        image: '/cards/c_asteroid.png',
        text: "Removes 1 level from your Nemesis' highest level poker hand at the start of the PvP Blind.",
      },
    ],
  },
  {
    id: 'random-bans',
    title: 'Random bans',
    rulesets: ['smallworld'],
    entries: [
      {
        name: '75% banned',
        text: 'Each game bans a random 75% of the Jokers of every rarity, the Tarot, Planet and Spectral Cards, the Vouchers, the Booster Packs and the Tags. Everyone with the same seed has the same bans. The Soul and Black Hole are never among them. Cavendish is banned together with Gros Michel, and an upgraded Voucher together with its base Voucher.',
      },
      {
        name: 'Duplicates',
        text: 'Cards you already have can appear again, as if you always had Showman.',
      },
      {
        name: 'Replacements',
        text: 'A banned Tag, or a banned Voucher or consumable your deck starts with, is replaced by one that is not banned.',
      },
    ],
  },
  {
    id: 'decks-and-stakes',
    title: 'Multiplayer decks and stakes',
    intro:
      'Private lobbies and practice can use all of these. In matchmaking, only Orange, Violet and Cocktail Deck and Spectral+ Stake come up, and only in Expanded and Small World. The other decks can still be part of a Cocktail Deck.',
    rulesets: NOT_MAJOR_LEAGUE,
    entries: [
      {
        key: 'b_mp_orange',
        name: 'Orange Deck',
        image: '/decks/orange.png',
        text: 'Start with 2 copies of The Hanged Man and a Giga Standard Pack: choose 4 of 10 cards, skipping is not possible.',
      },
      {
        key: 'b_mp_violet',
        name: 'Violet Deck',
        image: '/decks/violet.png',
        text: '+1 Voucher in the shop. Vouchers are 50% off in Ante 1 and 30% off in Ante 2.',
      },
      {
        key: 'b_mp_cocktail',
        name: 'Cocktail Deck',
        image: '/decks/cocktail.png',
        text: 'Copies all effects of 3 other decks. In the draft, hover over it to see which ones.',
      },
      {
        key: 'b_mp_indigo',
        name: 'Indigo Deck',
        image: '/decks/indigo.png',
        text: 'Choose 1 more card from every Booster Pack, but you can only skip a pack if you can use none of its cards. Red Card is banned.',
      },
      {
        key: 'b_mp_oracle',
        name: 'Oracle Deck',
        image: '/decks/oracle.png',
        text: 'Start with Medium and Clearance Sale. Your money is capped at $75, with Seed Money at $100 and with Money Tree at $150.',
      },
      {
        key: 'b_mp_gradient',
        name: 'Gradient Deck',
        image: '/decks/gradient.png',
        text: 'For all Joker effects, cards also count as one rank higher and one rank lower.',
      },
      {
        key: 'b_mp_heidelberg',
        name: 'Heidelberg Deck',
        image: '/decks/heidelberg.png',
        text: 'At the end of the shop, creates a Negative copy of 1 random consumable you hold.',
      },
      {
        key: 'b_mp_echodeck',
        name: 'Echo Deck',
        text: 'Retriggers all playing cards. Blinds start at X1.2 size and grow by X0.2 each Ante.',
      },
      {
        key: 'stake_mp_planet',
        name: 'Planet Stake',
        text: "Black Stake's effects, plus Perishable Jokers and faster score scaling.",
      },
      {
        key: 'stake_mp_spectral',
        name: 'Spectral Stake',
        text: "Planet Stake's effects, plus Rental Jokers and even faster score scaling.",
      },
      {
        key: 'stake_mp_spectralplus',
        name: 'Spectral+ Stake',
        text: "Spectral Stake's effects, plus the fastest score scaling.",
      },
    ],
  },
  {
    id: 'traps',
    title: 'Trap cards',
    intro:
      'Off by default. In a Casual match in Balanced or Expanded the players vote, and one of their votes is drawn at random. In a private lobby the host can turn them on. The shop then also sells Trap Packs: choose 1 of 3 Traps for $4, or 1 of 5 for $6. The Trap goes face down to your Nemesis, takes no slot there and goes off once.',
    rulesets: NOT_MAJOR_LEAGUE,
    entries: [
      {
        key: 'c_mp_trap_alarm',
        name: 'Alarm',
        text: 'When your Nemesis rerolls the shop, gain 2 free rerolls.',
      },
      {
        key: 'c_mp_trap_arcane_lock',
        name: 'Arcane Lock',
        text: 'When your Nemesis takes a Trap card, they get trapped by it instead.',
      },
      {
        key: 'c_mp_trap_explosive_runes',
        name: 'Explosive Runes',
        text: 'When your Nemesis scores a Glass Card, every Glass Card scored in that hand breaks after it scores.',
      },
      {
        key: 'c_mp_trap_faithful_hound',
        name: 'Faithful Hound',
        text: 'When your Nemesis uses a Planet Card, gain 3 levels for the same poker hand.',
      },
      {
        key: 'c_mp_trap_fire_trap',
        name: 'Fire Trap',
        text: 'When your Nemesis plays a hand that contains a Pair, all scored cards lose 1 rank before they score. A 2 stays a 2.',
      },
      {
        key: 'c_mp_trap_forbiddance',
        name: 'Forbiddance',
        text: 'When your Nemesis discards, the cards they draw to refill their hand are face down.',
      },
      {
        key: 'c_mp_trap_glyph_of_warding',
        name: 'Glyph of Warding',
        text: 'When your Nemesis uses a Spectral Card, gain a Tag that opens a Jumbo Spectral Pack.',
      },
      {
        key: 'c_mp_trap_guards_and_wards',
        name: 'Guards and Wards',
        text: 'When your Nemesis adds a playing card to their deck, 2 Stone Cards are added too.',
      },
      {
        key: 'c_mp_trap_magic_mouth',
        name: 'Magic Mouth',
        text: 'When your Nemesis triggers a Blue or Purple Seal, steal the consumable. Without a free consumable slot, it is lost.',
      },
      {
        key: 'c_mp_trap_mental_prison',
        name: 'Mental Prison',
        text: 'When your Nemesis leaves a Wheel of Fortune behind in the shop or a Booster Pack, create up to 2 Wheels of Fortune, one for each free consumable slot.',
      },
      {
        key: 'c_mp_trap_phase_door',
        name: 'Phase Door',
        text: 'When your Nemesis is paid for held Gold Cards, gain $4 for every Gold Card in their hand.',
      },
      {
        key: 'c_mp_trap_programmed_illusion',
        name: 'Programmed Illusion',
        text: 'When your Nemesis opens a Booster Pack, a fake card is added to it. Choosing it uses up a pick and gives them nothing.',
      },
      {
        key: 'c_mp_trap_sepia_snake_sigil',
        name: 'Sepia Snake Sigil',
        text: 'When your Nemesis buys a Rare Joker, gain the same Joker if you have a free Joker slot. Its edition is not copied.',
      },
      {
        key: 'c_mp_trap_snare',
        name: 'Snare',
        text: 'When your Nemesis skips a blind, gain a copy of the Tag.',
      },
      {
        key: 'c_mp_trap_symbol',
        name: 'Symbol',
        text: 'When your Nemesis plays a hand that contains a Flush, all scored cards change to random suits.',
      },
      {
        key: 'c_mp_trap_web',
        name: 'Web',
        text: 'When your Nemesis uses a consumable that is not a Trap, gain a Negative copy of it.',
      },
    ],
  },
  {
    id: 'modes',
    title: 'More than two players',
    intro: 'Each mode decides the PvP Blind in its own way.',
    entries: [
      {
        name: 'Nemesis',
        text: 'In a private lobby with more than two players, you get a new Nemesis every Ante. With an odd number of players, one of them faces a normal Boss Blind instead and cannot lose a life on it.',
        rulesets: NOT_MAJOR_LEAGUE,
      },
      {
        name: 'Battle Royale',
        text: 'Everyone plays the PvP Blind together. The lower half of the scores, rounded down, lose a life each, and so does anyone tied with them. The top score never loses one. The last player standing wins. Casual Small World with more than two players works the same way.',
      },
      {
        name: 'Teams',
        text: 'A team shares its lives. The scores of each team are added up, and the lower total costs that team a life.',
      },
      {
        name: 'Manhunt',
        text: 'Only in private lobbies. One Runner with 1 life against Hunters with 7 lives each. A Hunter who does not beat the score of the Runner loses a life. The Runner is out when a Hunter beats their score, and wins by clearing Ante 8 or when no Hunter is left.',
        rulesets: NOT_MAJOR_LEAGUE,
      },
      {
        name: 'Hieroglyph and Petroglyph',
        text: 'Back in Manhunt. When the Runner redeems one, every Hunter gains a life.',
        rulesets: MULTIPLAYER_CONTENT,
      },
    ],
  },
]
