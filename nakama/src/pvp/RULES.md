# Standard 1v1 referee map

Read [scored rounds](rules.ts), [life costs](lives.ts) and [pending deaths](pending_death.ts).
Run `pnpm --filter bmp-nakama-modules pvp:map` for the current counts and gaps.

One row is one named decision, not a line of Lua, a relay action or a test count.
The denominator is this reviewed slice of **standard 1v1**, not all PvP. It excludes
cards, scoring a hand, deck drafts, transport, settlement and other game modes.
The references are in BalatroMultiplayerPvP (`7e2289f5`); `referee` means
`pvp_api/referee.lua`, `PD` means `lib/pending_death.lua`.

| ID | Level | What should happen? | Lua reference |
|---|---|---|---|
| round.play | shadow | Both players have hands: play continues. | referee: `referee_resolve_2p_round` |
| round.chase | shadow | An exhausted leader waits for the trailing player. | referee: `referee_resolve_2p_round` |
| round.tie | shadow | Equal totals wait until both are out, then nobody loses a life. | referee: `try_resolve_round` |
| round.loss | shadow | An exhausted player strictly behind loses one life. | referee: `try_resolve_round` |
| round.match | shadow | Taking the last life wins the match. | referee: `try_resolve_round` |
| round.score | shadow | Compare cumulative score text by value, including towers. | `lib/score.lua`, MPAPI.BigScore |
| blind.loss | shadow | Failing an ordinary blind costs one life when death on loss is enabled. | referee: `referee_on_fail_round` |
| blind.guard | shadow | The same round cannot charge a second blind loss. | referee: `lose_life` |
| blind.rearm | shadow | A new round makes the player vulnerable to blind loss again. | referee: `referee_on_new_round` |
| timer.ante | shadow | Each charged ante expiry takes a life without consuming or resetting the blind guard. | referee: `referee_on_fail_timer` |
| timer.pvp | model | A PvP expiry takes one hand, not a life directly. Never go below zero hands. | referee: `referee_on_fail_pvp_timer` |
| blind.final | model | A failed blind stays failed even if later reported beaten. | PD: `record` |
| death.wait | model | After a last-life blind loss, wait for the opponent at that ante and blind. | referee: `begin_pending_death`, PD: `decide` |
| death.beaten | model | Beating or skipping that blind wins, even if the opponent later leaves. | PD: `decide`, `ui/game/functions.lua`: `skip_blind` |
| death.survive | model | Failing that blind with lives left also wins. | PD: `decide` |
| death.draw | model | Without a beaten result, the opponent reaching zero lives draws. | PD: `decide` |
| death.leave | model | Leaving before a result awards the dead player the win. Their own departure is not a forfeit. | PD: `decide`, referee: `referee_pending_death_on_player_gone` |
| entry.boss | next | Standard Nemesis replaces the boss starting at the configured ante. | `gamemodes/attrition.lua`: `get_blinds_by_ante` |
| entry.confirm | next | Both players must confirm readiness for the same blind. | referee: `open_ready_check`, `finish_ready_check` |
| entry.first | next | The first player to ready is named first at blind start. | referee: `referee_on_ready_blind`, `start_blind_2p` |
| timer.restart | next | Restart the ante timer after a surviving expiry, not a fatal one. | `lib/ante_timer.lua`: `on_run_out` |
| timer.elimination | next | A last-life ante expiry alone does not open a pending death. | referee: `referee_on_fail_timer` |
| match.forfeit | next | Outside a pending death, the sole survivor wins a forfeit. | `pvp_api/gamemodes.lua`: `on_player_forfeit` |
| match.draw | next | Both players must vote for a draw within the vote window. | `pvp_api/run_actions.lua`: `register_draw_vote` |
| match.reseed | next | A unanimous seed vote restarts on a new seed without repeating the draft. | `pvp_api/run_actions.lua`: `register_seed_vote` |

## Moving a row forward

1. Add a stable ID and a reference at `next`. New discoveries grow the denominator.
2. `model` needs a passing pure example named `[id] …` in a rule test file.
3. `shadow` also needs a passing `[id] …` in [shadow.test.ts](shadow.test.ts)
   through the match adapter. Here it means **compared when evidence permits**,
   not authoritative or verified against production traffic. Ordinary blind
   and ante losses feed the next scored comparison, not a new verdict message.

The map command checks the table against executed tests. Skips, missing examples,
unknown IDs and unrecorded promotions fail. The PR check also compares the previous
table by ID: adding a rule cannot hide removing or downgrading another. The checks
cannot judge whether an example correctly captures the Lua rule; review that
when the client changes.
