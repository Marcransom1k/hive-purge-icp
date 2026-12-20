# Hive Purge on ICP

**Hive Purge**, a grimdark browser FPS, packaged for the [Internet Computer](https://internetcomputer.org/) (ICP). The game is served from an ICP **asset canister**, and player runs are recorded by a persistent **Motoko leaderboard canister** stored on-chain.

> **Playable web build:** [Hive Purge on here.now](https://mantra-juniper-8r7a.here.now/)
> This is the original v3 web build, hosted the normal way and without the ICP leaderboard. The ICP version in this repo currently runs on a local ICP replica only and has not been deployed to ICP mainnet.

## What's in here

| Part | Canister | What it does |
| --- | --- | --- |
| Game frontend | `hive_purge_frontend` (asset canister) | Serves the single-file Hive Purge build (`dist/index.html`) plus the leaderboard add-on (`dist/icp-leaderboard.js`). |
| On-chain leaderboard | `hive_purge_leaderboard` (Motoko) | Stores the best run for each player, ranks them, and keeps its state across canister upgrades. |

### Leaderboard add-on ("Ledger of the Fallen")

`leaderboard-ui/icp-leaderboard.js` is the readable source. It is bundled with [`@dfinity/agent`](https://www.npmjs.com/package/@dfinity/agent) into `src/hive_purge_frontend/dist/icp-leaderboard.js`. The add-on:

- adds a **LEDGER OF THE FALLEN** button to the HUD and title screen, and an on-chain submit box to the game-over and victory screens;
- reads the current run from the game's own HUD (stage name, wave, kills) without changing the game code;
- gives each browser a local Ed25519 identity (saved in `localStorage`) so the canister can tell players apart without a login;
- finds the leaderboard canister through `dist/icp-config.json`, which is generated at deploy time;
- shows an offline message if the canister can't be reached, so the game still plays normally.

## Architecture

```
Browser
  │  GET /                     ┌──────────────────────────────┐
  ├───────────────────────────▶│ hive_purge_frontend (assets) │  index.html, icp-leaderboard.js, icp-config.json
  │                            └──────────────────────────────┘
  │  submitScore / getTopScores (Candid, via @dfinity/agent)
  └───────────────────────────▶┌──────────────────────────────┐
                               │ hive_purge_leaderboard (Motoko)│  stable: best runs, total runs, cooldowns
                               └──────────────────────────────┘
```

## Leaderboard canister API

Defined in [`src/hive_purge_leaderboard/main.mo`](src/hive_purge_leaderboard/main.mo).

| Method | Type | Description |
| --- | --- | --- |
| `submitScore(callsign : Text, stage : Nat, wave : Nat, kills : Nat)` | update | Validates the run, computes the score, and keeps it if it beats the caller's previous best. Returns `#ok { entry; improved; totalRuns }` or `#err Text`. |
| `getTopScores(limit : Nat)` | query | Top entries, ranked. `limit` is capped at 50. |
| `getTotalRuns()` | query | Number of accepted submissions. |
| `getBestFor(who : Principal)` | query | A player's best entry and rank, or `null`. |
| `getStats()` | query | `{ players; totalRuns; scoring }`, where `scoring` is the formula as text. |

### Scoring

The score follows the same ordering the game uses for its local "best descent" record: deepest stage first, then wave, with kills as the tiebreaker.

```
score = stage × 1,000,000 + wave × 1,000 + min(kills, 999)
```

Stages: 1 Ash Gates · 2 Blood Chapel · 3 Choir Gullet · 4 Vent Heart. If two scores are equal, the earlier submission ranks higher. Each player (principal) keeps only their best run.

### Validation and limits

- Anonymous callers are rejected.
- `stage` must be 1–4, `wave` 1–999, and `kills` at most 100,000.
- Callsigns are cleaned up: markup tags and disallowed characters are removed, repeated spaces are collapsed, and the result must be 2–16 characters from letters, digits, spaces, `-`, `_` and `.`.
- Each principal must wait 5 seconds between submissions.
- The board keeps at most the top 500 players, which bounds the canister's storage.
- State is declared `stable`, so the leaderboard survives canister upgrades.

### Honest limitations

This is a **prototype**. The browser reports the stage, wave and kills, and the canister checks only that they are in range. It cannot prove that a run actually happened, so a modified client could submit made-up (but in-range) results. A browser-generated identity is also easy to replace, so one person can appear as several players. A mainnet release would need anti-cheat, for example server- or canister-verified game sessions, signed run proofs or replay checks, and Internet Identity or another sybil-resistant login. Scores here should be read as a demo leaderboard, not a competitive ranking.

## Project layout

```
dfx.json                                   # canister definitions
package.json                               # helper npm scripts
src/hive_purge_leaderboard/main.mo         # Motoko leaderboard canister
src/hive_purge_frontend/dist/
  index.html                               # Hive Purge v3 + one <script> tag for the add-on
  icp-leaderboard.js                       # bundled leaderboard add-on
  .ic-assets.json5                         # asset canister headers
  icp-config.example.json                  # template for the generated icp-config.json
leaderboard-ui/icp-leaderboard.js          # add-on source (before bundling)
leaderboard-ui/package.json                # @dfinity/* + esbuild
scripts/write-icp-config.sh                # writes dist/icp-config.json from deployed canister IDs
scripts/node_check.mjs                     # reads the leaderboard from Node via @dfinity/agent
```

## Local quickstart

`dfx deploy` runs `npm run build` when a root `package.json` exists. Here that script only prints a note, because the frontend files are already committed.

Requirements: [`dfx`](https://internetcomputer.org/docs/building-apps/getting-started/install) (built and tested with dfx 0.33.1) and Node.js 18+.

```bash
git clone https://github.com/Marcransom1k/hive-purge-icp.git
cd hive-purge-icp

dfx start --background
dfx deploy                                   # creates and installs both canisters

npm run config                               # writes dist/icp-config.json with the local canister IDs
dfx deploy hive_purge_frontend               # uploads the config to the asset canister
```

Then open the frontend canister in a browser:

```bash
echo "http://$(dfx canister id hive_purge_frontend).localhost:4943/"
```

Optional: rebuild the add-on bundle after editing its source. The committed bundle is the one tested locally; a fresh esbuild run may produce slightly different output, so test it after rebuilding.

```bash
npm run install:ui
npm run build:ui
```

Try the canister from the command line:

```bash
dfx canister call hive_purge_leaderboard getStats
dfx canister call hive_purge_leaderboard getTopScores '(10)'
dfx identity new player --storage-mode plaintext   # submitScore rejects anonymous callers
dfx identity use player
dfx canister call hive_purge_leaderboard submitScore '("Warden Ash", 2, 5, 30)'
```

Or read it from Node:

```bash
npm run check
```

## Mainnet deployment

Deploying to ICP mainnet creates canisters, and they need **cycles** (paid for with ICP). Nothing in this repo has been deployed to mainnet yet.

```bash
dfx identity new deployer && dfx identity use deployer   # or use an existing identity
# Fund the identity with ICP and convert some to cycles (dfx cycles / the NNS or ICP dashboard).

dfx deploy --network ic
npm run config:ic
dfx deploy hive_purge_frontend --network ic
```

The game is then at `https://<hive_purge_frontend canister id>.icp0.io/`. Top up the canisters' cycles now and then so they aren't frozen or deleted.

## Verification status

- The Motoko leaderboard was compiled and deployed with `dfx` on a local replica. Score submission, callsign cleanup, the anonymous-caller rejection, the cooldown, ranking and the query methods were checked with `dfx canister call`.
- The asset canister served the game and add-on over HTTP (status 200) on the local replica.
- The leaderboard was read from Node with `@dfinity/agent`.
- Not yet done: a full in-browser play-through check of the ICP build (a headless-browser run timed out on the 3D WebGL page), and any mainnet deployment.

## Related

- Playable web build: https://mantra-juniper-8r7a.here.now/
- Solidity portfolio project (ERC-20 + presale dApp): https://github.com/Marcransom1k/Erc20-presell-dapp

