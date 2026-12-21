import { describe, expect, it } from 'vitest';
import {
  MIN_TRACKER_TEAMS,
  parseTrackerPage,
  trackerPageToText,
} from '@/lib/nbl/nblRosterTracker';

const LEGACY_HTML = `
<html><body>
<h2>Adelaide 36ers</h2>
<p>Head coach: Trevor Gleeson</p>
<p>Contracted: Bryce Cotton, Ben Griscti (IP)</p>
<p>Incoming: Isaac White</p>
<p>Departed: Someone Else</p>
<h2>Sydney Kings</h2>
<p>Head coach: Brian Goorjian</p>
<p>Contracted: Xavier Cooks, Jaylin Galloway</p>
</body></html>
`;

const NEXT_PAYLOAD = String.raw`63:["$","$L67",null,{"html":"<p><em>Last updated: September 18.</em></p><p>Head coach: Trevor Gleeson</p><p>Contracted: Bryce Cotton, Isaac Humphries</p><p>Incoming: </p><p>Departed: </p><p>Head coach: Brian Goorjian</p><p>Contracted: Xavier Cooks</p>"}]`;

const CURRENT_ARTICLE = `{"html":"<p><em>Last updated: September 18.</em></p><p>The Hungry Jack's NBL27 Season is getting closer as each week of off-season rolls on, with teams continuing to piece together what they hope will be the right mix to compete for a championship.</p><p>While several marquee free agents have settled into new teams, nine clubs are still searching for the right formula to dethrone the reigning champions, the Sydney Kings, who have kept the core of last season’s title-winning squad intact.</p><p>So, snap up your membership, shortlist your SuperCoach options, and keep an eye on each team's squad with the NBL27 Roster Tracker.</p><p><strong><em>IP = Import, NS = Next Star, DP = Development Player, NRP = Nominated Replacement Player</em></strong></p>"}`;

describe('NBL roster tracker parser', () => {
  it('reads team lists from the old HTML article layout', () => {
    const teams = parseTrackerPage(LEGACY_HTML);
    expect(teams).toHaveLength(2);
    expect(teams[0]?.team).toBe('Adelaide 36ers');
    expect(teams[0]?.players.map((p) => p.name)).toEqual(['Ben Griscti', 'Bryce Cotton', 'Isaac White']);
    expect(teams[1]?.team).toBe('Sydney Kings');
  });

  it('reads roster lists from the Next.js article html payload', () => {
    const text = trackerPageToText(NEXT_PAYLOAD);
    expect(text).toMatch(/Head coach:\s*Trevor Gleeson/i);
    const teams = parseTrackerPage(NEXT_PAYLOAD);
    expect(teams.map((t) => t.team)).toEqual(['Adelaide 36ers', 'Sydney Kings']);
    expect(teams[0]?.players.some((p) => p.name === 'Bryce Cotton')).toBe(true);
  });

  it('returns no teams when the live article no longer includes roster lists', () => {
    const teams = parseTrackerPage(CURRENT_ARTICLE);
    expect(teams.length).toBeLessThan(MIN_TRACKER_TEAMS);
    expect(teams).toHaveLength(0);
  });
});
