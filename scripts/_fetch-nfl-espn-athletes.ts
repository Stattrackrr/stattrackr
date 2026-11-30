/**
 * One-shot: pull ESPN NFL team metadata + roster athlete ids into lib/nfl/.
 * Run: npx tsx scripts/_fetch-nfl-espn-athletes.ts
 */
import fs from 'fs';
import path from 'path';

type TeamRow = {
  id: string;
  abbr: string;
  name: string;
  shortName: string;
  city: string;
};

type AthleteRow = {
  id: string;
  name: string;
  team: string;
};

async function main() {
  const teamsRes = await fetch('https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams?limit=50');
  if (!teamsRes.ok) throw new Error(`teams ${teamsRes.status}`);
  const teamsJson = (await teamsRes.json()) as any;
  const teams: TeamRow[] = (teamsJson.sports?.[0]?.leagues?.[0]?.teams || []).map((t: any) => ({
    id: String(t.team.id),
    abbr: String(t.team.abbreviation || '').toUpperCase(),
    name: String(t.team.displayName || ''),
    shortName: String(t.team.name || ''),
    city: String(t.team.location || ''),
  }));

  const athletes: AthleteRow[] = [];
  for (const team of teams) {
    const rosterRes = await fetch(
      `https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams/${team.id}/roster`
    );
    if (!rosterRes.ok) {
      console.warn('roster fail', team.abbr, rosterRes.status);
      continue;
    }
    const roster = (await rosterRes.json()) as any;
    for (const group of roster.athletes || []) {
      for (const a of group.items || []) {
        if (!a?.id || !a?.displayName) continue;
        athletes.push({ id: String(a.id), name: String(a.displayName), team: team.abbr });
      }
    }
    await new Promise((r) => setTimeout(r, 60));
  }

  const byId = new Map(athletes.map((a) => [a.id, a]));
  const list = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));

  const outDir = path.join(process.cwd(), 'lib', 'nfl');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'espnAthletes.json'), JSON.stringify(list));
  fs.writeFileSync(path.join(outDir, 'espnTeams.json'), JSON.stringify(teams, null, 2));
  console.log(`wrote ${teams.length} teams, ${list.length} athletes -> lib/nfl/`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
