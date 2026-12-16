/**
 * One-shot: delete soccer:af:v1:teamstats:* keys (fixture×team snapshots).
 * They rebuild from warm crons; ~12k keys were inflating Redis key count.
 * Dry-run by default; pass --apply to delete.
 */
import fs from 'node:fs';
import path from 'node:path';

const APPLY = process.argv.includes('--apply');
const env = fs.readFileSync(path.join(process.cwd(), '.env.local'), 'utf8');
const url = (env.match(/^\s*UPSTASH_REDIS_REST_URL\s*=\s*"?([^"\r\n]+)"?/m) || [])[1]?.trim()!;
const token = (env.match(/^\s*UPSTASH_REDIS_REST_TOKEN\s*=\s*"?([^"\r\n]+)"?/m) || [])[1]?.trim()!;

async function upstash(cmd: unknown[]): Promise<unknown> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(cmd),
  });
  const json = (await res.json()) as { result?: unknown; error?: string };
  if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
  return json.result;
}

async function main() {
  let cursor = '0';
  const keys: string[] = [];
  do {
    const result = (await upstash([
      'SCAN',
      cursor,
      'MATCH',
      'soccer:af:v1:teamstats:*',
      'COUNT',
      500,
    ])) as [string, string[]];
    cursor = String(result[0]);
    keys.push(...(result[1] || []));
  } while (cursor !== '0');

  console.log(`found ${keys.length} teamstats keys; apply=${APPLY}`);
  if (!APPLY || !keys.length) return;

  let deleted = 0;
  for (let i = 0; i < keys.length; i += 50) {
    const batch = keys.slice(i, i + 50);
    await upstash(['DEL', ...batch]);
    deleted += batch.length;
    if (deleted % 500 === 0 || deleted === keys.length) {
      console.log(`deleted ${deleted}/${keys.length}`);
    }
  }
  console.log('done', deleted);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
