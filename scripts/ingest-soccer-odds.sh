#!/usr/bin/env bash
# Soccer live odds ingest (NBA/NBL parity). Hits production Redis only.
#
# Usage:
#   PROD_URL=... CRON_SECRET=... bash scripts/ingest-soccer-odds.sh
#
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
exec bash "$ROOT/scripts/ci-curl-prod-cron.sh" /api/cron/warm-soccer-oddsnet 280
