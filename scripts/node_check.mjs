// Smoke test: read the leaderboard canister from Node with @dfinity/agent.
// Usage (from the repo root, after "npm run install:ui" and "dfx deploy"):
//   node scripts/node_check.mjs [local|ic]
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(new URL("../leaderboard-ui/package.json", import.meta.url));
const { Actor, HttpAgent } = require("@dfinity/agent");

const network = process.argv[2] || "local";
const canisterId =
  process.env.LEADERBOARD_CANISTER_ID ||
  execFileSync("dfx", ["canister", "id", "hive_purge_leaderboard", "--network", network], { encoding: "utf8" }).trim();
const host = network === "ic" ? "https://icp-api.io" : "http://127.0.0.1:4943";

const idlFactory = ({ IDL }) => {
  const Entry = IDL.Record({
    rank: IDL.Nat, callsign: IDL.Text, score: IDL.Nat, stage: IDL.Nat, stageName: IDL.Text,
    wave: IDL.Nat, kills: IDL.Nat, timestampNs: IDL.Int, submitter: IDL.Principal,
  });
  return IDL.Service({
    getTopScores: IDL.Func([IDL.Nat], [IDL.Vec(Entry)], ["query"]),
    getTotalRuns: IDL.Func([], [IDL.Nat], ["query"]),
    getStats: IDL.Func([], [IDL.Record({ players: IDL.Nat, totalRuns: IDL.Nat, scoring: IDL.Text })], ["query"]),
  });
};

const agent = await HttpAgent.create({ host });
if (network !== "ic") await agent.fetchRootKey();
const actor = Actor.createActor(idlFactory, { agent, canisterId });

const stats = await actor.getStats();
console.log(`canister ${canisterId} (${network}): players=${stats.players} totalRuns=${stats.totalRuns}`);
console.log(`scoring: ${stats.scoring}`);
for (const e of await actor.getTopScores(10n)) {
  console.log(`#${e.rank} ${e.callsign} | ${e.stageName} | wave ${e.wave} | ${e.kills} felled | score ${e.score}`);
}

