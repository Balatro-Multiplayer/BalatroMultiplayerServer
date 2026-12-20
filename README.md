# BalatroMultiplayerServer

The backend for Balatro Multiplayer (BMP), a mod platform that adds online
multiplayer to Balatro. Game clients talk to a [Nakama](https://heroiclabs.com/nakama/)
server running the runtime module in [`nakama/`](nakama); the website and the
web admin panel run on an Express API backed by PostgreSQL.

## The BMP repos

All under [github.com/Balatro-Multiplayer](https://github.com/Balatro-Multiplayer):

| Repo | What it is |
|------|------------|
| [BalatroMultiplayerServer](https://github.com/Balatro-Multiplayer/BalatroMultiplayerServer) (this repo) | Nakama runtime module, website/admin API, website, chat moderation service |
| [BalatroMultiplayerAPI](https://github.com/Balatro-Multiplayer/BalatroMultiplayerAPI) | Client mod library (global `MPAPI`): connection, lobbies, actions, gamemodes, replay recorder |
| [BalatroMultiplayerPvP](https://github.com/Balatro-Multiplayer/BalatroMultiplayerPvP) | PvP mod built on MPAPI |
| [BalatroMultiplayerSpeedrunning](https://github.com/Balatro-Multiplayer/BalatroMultiplayerSpeedrunning) | Speedrun (SPDRN) gamemodes built on MPAPI |

The client mods only ever talk to Nakama. Nothing in a game client calls the
Express API directly.

## Self Hosting and Local Development

[`compose.local.yml`](compose.local.yml) runs a server on your own machine
with plain `docker compose` commands. It does not use `docker-compose.yml`
(the Official server's file). Settings go in a `.env` file in the repo folder
(copy [`.env.example`](.env.example)); every setting is optional.

You can run two kinds of server (`BMP_SERVER_KIND`):

- A **Community server** (the default), to self host: Postgres and Nakama.
  Players log in with Device login, so the server needs no Steam Web API key.
  Casual, Ranked and private lobbies work; ratings stay on this server.
  Docker builds the Nakama bundle, so you need no Node or pnpm. See
  [Run a Community server](#run-a-community-server).
- A **Dev server**, for local development: the same, plus the API, the
  website, a Nakama bundle that rebuilds on save, and every dev flag allowed.
  Game clients connect to it with the [Dev mod](#dev-mod). See
  [Dev server](#dev-server).

### Run a Community server

You need Docker with Compose (Docker Desktop, or Docker Engine with the
Compose plugin) and `git`.

1. Get this repo:

   ```sh
   git clone https://github.com/Balatro-Multiplayer/BalatroMultiplayerServer.git
   cd BalatroMultiplayerServer
   ```

2. Start the server:

   ```sh
   docker compose -f compose.local.yml up -d
   ```

3. Wait until `bmp-nakama` shows `(healthy)`:

   ```sh
   docker compose -f compose.local.yml ps
   ```

4. Join it from a game. Each player follows "Join a Community server" in the
   [MPAPI README](https://github.com/Balatro-Multiplayer/BalatroMultiplayerAPI#join-a-community-server).
   On the machine that runs the server, the address is `127.0.0.1`, port
   `7350`.

Nakama now listens on `127.0.0.1:7350` for game clients. Its console is on
`http://127.0.0.1:7351` (user `admin`, password `localdevpassword` unless you
set `NAKAMA_CONSOLE_PASSWORD`).

Other commands:

```sh
docker compose -f compose.local.yml logs -f nakama   # follow the server log
docker compose -f compose.local.yml down             # stop; add -v to delete all data
git pull && docker compose -f compose.local.yml up -d --build   # update
```

#### Let other machines join

By default only the machine that runs the server can join. To let other
machines join:

1. Copy [`.env.example`](.env.example) to `.env` in the repo folder.
2. In `.env`, set `NAKAMA_BIND_ADDRESS=0.0.0.0`.
3. In `.env`, give every key in the "Community server" block a long random
   value of your own (`NAKAMA_HTTP_KEY`, `NAKAMA_SESSION_KEY`,
   `NAKAMA_REFRESH_KEY`, `NAKAMA_CONSOLE_PASSWORD`,
   `NAKAMA_CONSOLE_SIGNING_KEY`, `INTERNAL_API_KEY`, `JWT_SECRET`,
   `ADMIN_SECRET`, `PLAYER_ID_SALT`). The defaults are public. Set
   `PLAYER_ID_SALT` once and never change it. Do not change
   `NAKAMA_SERVER_KEY`: the game sends `defaultkey`.
4. Run `docker compose -f compose.local.yml up -d` again.
5. Let TCP port `7350` through your firewall (and your router, for players
   outside your network).

Players then use your machine's address as `server_host`. The connection is
plain, not TLS, so set `server_secure = false`. The console (port `7351`)
stays on your machine.

### Dev server

A Dev server is for contributors. It is a Community server plus the API, the
website, a Nakama bundle that rebuilds on save, and every dev flag allowed.
You need Docker with Compose and `git`. You need Node and pnpm only to run
the tests or to work on the API or the website outside Docker.

1. Get this repo (see [Run a Community server](#run-a-community-server)).

2. Copy [`.env.example`](.env.example) to `.env`, and uncomment the two lines
   of its "Dev server" block:

   ```sh
   BMP_SERVER_KIND=dev
   COMPOSE_PROFILES=dev
   ```

3. Start the server:

   ```sh
   docker compose -f compose.local.yml up --build --watch
   ```

   This stays in the foreground and shows the logs. To run it in the
   background, use `up -d`, then `docker compose -f compose.local.yml watch`
   when you change `nakama/src`.

4. Wait until `bmp-nakama` and `bmp-api` show `(healthy)` in
   `docker compose -f compose.local.yml ps`.

5. Make the test accounts and a web admin login (see [Test data](#test-data)):

   ```sh
   docker compose -f compose.local.yml run --rm seed
   ```

6. Install the [Dev mod](#dev-mod) next to MPAPI, then start the game.

| Service | Address |
|---|---|
| Nakama, for game clients | `127.0.0.1:7350` (plain, not TLS) |
| Nakama console | `http://127.0.0.1:7351` (user `admin`, password `localdevpassword`) |
| API | `http://127.0.0.1:8788` |
| Website and web admin panel | `http://127.0.0.1:3000` |
| Postgres | in the `bmp-postgres` container only |

#### Change the Nakama code

Commit the TypeScript, not `nakama/modules/index.js`. Docker builds the
bundle inside the Nakama image. With `--watch`, Compose rebuilds and
restarts Nakama when you save a file in `nakama/src` or `packages/types/src`.
Without the watcher, run:

```sh
docker compose -f compose.local.yml up -d --build nakama
```

The bundle must stay one plain script (no exports, not minified): Nakama finds
`InitModule` and every handler by its global name.

#### Change the API or the website

The `api` and `web` containers run a built image, so they do not follow your
edits. Rebuild them after a change:

```sh
docker compose -f compose.local.yml up -d --build api web
```

To work on the website with hot reload, stop the `web` container and run it
outside Docker. It uses the API container on `127.0.0.1:8788`:

```sh
docker compose -f compose.local.yml stop web
pnpm install
pnpm --filter balatro-multiplayer-web dev
```

Run the API in Docker: Postgres is not published to your machine, so an API
outside Docker cannot reach it.

A schema change goes through Drizzle (`pnpm generate`, see
[Tests, typecheck and lint](#tests-typecheck-and-lint)). After `up --build`,
the `migrate` service applies the new migration before the API starts.

#### Dev flags

Set these in `.env`. A Dev server allows all four dev flags. A Community
server refuses `ALLOW_RANKED_LOBBIES` and the two `DEV_` flags, and the
Official server refuses all four: Nakama and the API do not start with a
refused flag on. The last two rows are not dev flags: every server kind reads
them.

| Variable | Dev server default | Effect |
|---|---|---|
| `ALLOW_DEVICE_AUTH` | on | Device login (no Steam Web API key needed). |
| `ALLOW_RANKED_LOBBIES` | on | A client may create a ranked lobby directly, without the matchmaker. |
| `DEV_AUTO_VERIFY_LAUNCHER` | off | The API marks every player's launcher as checked. |
| `DEV_FAKE_LAUNCHER_STRATEGY` | off | The API uses a stand-in launcher-integrity challenge when `packages/internal` has none. |
| `LOBBY_GRACE_SECONDS` | 120 | How long a lobby waits for a player who dropped. |
| `RESULT_TIMEOUT_SECONDS` | 60 | How long a lobby waits for the result of a game. |

`true` or `1` turns a flag on, `false` or `0` turns it off. After you change
`.env`, run `up` again: `restart` does not read `.env`.

#### PvP shadow referee (off by default)

Start with [the 1v1 rules](nakama/src/pvp/rules.ts) and their
[executable examples](nakama/src/pvp/rules.test.ts). **The host still decides.**
The observer only writes Nakama INFO logs. It doesn't send messages, change
acks, write results, rate players or flag accounts.

The [rule inventory](nakama/src/pvp/RULES.md) separates decisions modeled in
TypeScript from those the observer can check. Run
`pnpm --filter bmp-nakama-modules pvp:map` to see the counts and outstanding
rules. The PR check requires passing examples for every mapped rule and
rejects removals and downgrades, even when the total has increased.

Set `PVP_SHADOW_REFEREE=true` (or `1`) in the Compose environment and recreate
Nakama, or pass `--runtime.env PVP_SHADOW_REFEREE=true` to Nakama directly.
Unset it to turn it off. Start a **new ranked Expanded** match: the observer
requires the matching queue, Nemesis/attrition options and metadata, both
original players and the original host. Private, casual, custom, shared,
Almanac, team and Manhunt games are out of scope. An enabled timer is fine;
losing a hand on time, a forfeit, disconnect, host change, unsupported start
or observer error stops observation for that run. Nothing is checkpointed.

Search for `pvp_shadow` in Nakama logs. Each JSON record identifies the run,
round and players; revision pairs follow `players` order. Only committed
`pvp_start_blind` broadcasts with matching entry, round and run IDs count.
The observer keeps the latest 16 **cumulative** hand reports per player for
the current round. It never infers a hand from replay events or checks cards.
There is at most one comparison or close record per blind (32 per run), plus
one reason for stopping.

- `agree` / `disagreement`: compare `expected` with `host` at **host.revisions**,
  not necessarily the newest reports. `reason` identifies the first difference.
  This is evidence about relayed inputs, not delivery or cheating.
- `round-only`: the comparable round facts agree, but not all life checks
  were possible. Only an explicit four-life start with uninterrupted history
  supports checking absolute lives and match winner. Between scored blinds,
  the observer pairs a failed blind report with a blind or ante-timer charge
  and a loss announcement. It computes the total independently, never from
  the announced count or checkpoint. Missing evidence, unresolved guards
  and disagreements disable life checks, not round comparisons.
- `waiting` / `missing-outcome`: at the next blind or run close there was no
  resolved host state. The latest pair either still allowed play or decided
  the round, respectively. Neither is counted as a rule disagreement.
- `missing-evidence`, `conflict`, `unsupported`: missing, invalid or evicted
  inputs, contradictory retries, or a path the observer doesn't model.
  Late reports can fill gaps until the next blind or run close.

#### Stop and update

```sh
docker compose -f compose.local.yml down    # stop; add -v to delete all data
git pull && docker compose -f compose.local.yml up --watch --build   # update
```

To empty the databases, see [Test data](#test-data).

`down` stops the services of the profiles in `.env`. If you started extra
profiles on the command line, give the same profiles to `down`.

### Test data

```sh
docker compose -f compose.local.yml run --rm seed    # test players and a web admin login
docker compose -f compose.local.yml run --rm reset   # empty both databases
docker compose -f compose.local.yml restart          # after a reset
```

`seed` makes the Nakama accounts `TestPlayer1` to `TestPlayer4` and prints a
link that logs the website in as the admin `LocalAdmin`. Run it again for a new
link. Both refuse to run on the Official server.

### Dev mod

The Dev mod is a client mod for contributors, in [`dev/client/`](dev/client).
It points the game at a Dev server and lets one game log in as a chosen test
account. Players never install it.

Install it next to MPAPI: copy or symlink `dev/client` into Balatro's `Mods/`
folder (any folder name, for example `Mods/MultiplayerDev`). It needs an MPAPI
with `MPAPI.dev`. It reads these environment variables when the game starts:

| Variable | Effect |
|---|---|
| none | Use the Dev server at `127.0.0.1:7350` (plain, not TLS) and Device login with your Steam id |
| `BMP_SERVER_HOST`, `BMP_SERVER_PORT` | Use this host and port instead (port 443 if `BMP_SERVER_PORT` is not set). The rest stays MPAPI's default: TLS, `defaultkey` and the Official website. So this reaches only a server behind TLS, not a plain Dev server on another machine. |
| `BMP_IMPERSONATE_NAME=<name>` | Log in as that test account (the same name is the same account) |
| `BMP_IMPERSONATE_ID=<id>` | Like `BMP_IMPERSONATE_NAME`, but the display name is `Dev-` and the first 8 characters of the id. Wins over the name. The id is not a Nakama user id: it picks the test account the same way a name does. |
| `BMP_DEV_STEAM_LOGIN=1` | Log in with Steam instead (wins over the two above). The server needs `STEAM_WEB_API_KEY` in `.env`. |

To run several game clients on one Steam account, start each one with a
different `BMP_IMPERSONATE_NAME`. The `seed` accounts are `TestPlayer1` to
`TestPlayer4`.

## AI Content Disclaimer

This repo does NOT use AI for art or other assets. It
uses generative AI in its development as a tool for writing code. The chat moderation service (`apps/moderation/`) uses a local AI model to
classify chat messages.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for
guidelines.

Changes to ratings, ranked, moderation or the wire contract with the client
mods are heavily scrutinized, so open an issue or ask on
[Discord](https://discord.gg/balatromp) first. A wire contract change also
needs a matching change in
[BalatroMultiplayerAPI](https://github.com/Balatro-Multiplayer/BalatroMultiplayerAPI).
Bug fixes and quality-of-life work are always welcome. Check the
[issues](https://github.com/Balatro-Multiplayer/BalatroMultiplayerServer/issues),
especially those tagged "Help Wanted".

## License

Each part of the repo has its own license:

| Path | License |
|------|---------|
| `apps/server/` | GPL-3.0, see [`apps/server/LICENSE`](apps/server/LICENSE) |
| `apps/web/` | AGPL-3.0, see [`apps/web/LICENSE`](apps/web/LICENSE) |
| `packages/internal/` | Proprietary, see [`packages/internal/LICENSE`](packages/internal/LICENSE) |
