#!/usr/bin/env bash
# Writes src/hive_purge_frontend/dist/icp-config.json from the deployed canister IDs.
# Usage: scripts/write-icp-config.sh [local|ic]   (default: local)
# Run it after "dfx deploy", then redeploy the frontend so the asset canister serves the new file:
#   dfx deploy hive_purge_frontend [--network ic]
set -euo pipefail

NETWORK="${1:-local}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/src/hive_purge_frontend/dist/icp-config.json"

cd "$ROOT"
LB="$(dfx canister id hive_purge_leaderboard --network "$NETWORK")"
FE="$(dfx canister id hive_purge_frontend --network "$NETWORK")"

cat > "$OUT" <<JSON
{
  "network": "$NETWORK",
  "leaderboardCanisterId": "$LB",
  "frontendCanisterId": "$FE"
}
JSON

echo "Wrote $OUT"
cat "$OUT"

