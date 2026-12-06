import { NextRequest, NextResponse } from 'next/server';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  buildSoccerRoleDvp,
  buildSoccerRoleDvpFromAf,
  type SoccerDvpApiResponse,
  type SoccerDvpTimeframe,
} from '@/lib/soccerDvp';
import { getCurrentSoccerSeasonYear } from '@/lib/soccerOpponentBreakdown';
import {
  currentSoccerClubSeasonYear,
  SOCCER_CLUB_LEAGUES,
  soccerClubLeagueById,
} from '@/lib/soccer/clubLeagues';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export type { SoccerDvpApiResponse };

function parseTimeframe(value: string | null): SoccerDvpTimeframe {
  const raw = String(value || '')
    .trim()
    .toLowerCase();
  if (raw === 'last5') return 'last5';
  if (raw === 'last10') return 'last10';
  return 'season';
}

function prebuiltSuffix(timeframe: SoccerDvpTimeframe): string {
  if (timeframe === 'last5') return '-last5';
  if (timeframe === 'last10') return '-last10';
  return '';
}

function normalizeToken(value: string | null | undefined): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeDvpTeamName(value: string | null | undefined): string {
  return normalizeToken(value)
    .replace(/\b(fc|afc|cf)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveLeagueId(
  leagueIdRaw: string | null,
  competitionName: string,
  competitionCountry: string
): number | null {
  const asId = Number.parseInt(String(leagueIdRaw || ''), 10);
  if (Number.isFinite(asId) && asId > 0) {
    return soccerClubLeagueById(asId)?.leagueId ?? asId;
  }

  const name = normalizeToken(competitionName);
  const country = normalizeToken(competitionCountry);
  if (!name) return null;

  const match = SOCCER_CLUB_LEAGUES.find((league) => {
    const leagueName = normalizeToken(league.name);
    const leagueCountry = normalizeToken(league.country);
    const nameOk =
      leagueName === name ||
      leagueName.includes(name) ||
      name.includes(leagueName) ||
      (name.includes('la liga') && league.key === 'la-liga') ||
      (name.includes('premier') && league.key === 'epl') ||
      (name.includes('serie a') && league.key === 'serie-a') ||
      (name.includes('bundesliga') && league.key === 'bundesliga') ||
      (name.includes('championship') && league.key === 'championship') ||
      (name.includes('liga portugal') && league.key === 'liga-portugal') ||
      (name.includes('belgian') && league.key === 'belgian-pro-league') ||
      ((name.includes('super lig') || name.includes('superlig')) && league.key === 'super-lig') ||
      ((name.includes('mls') || name.includes('major league soccer')) && league.key === 'mls') ||
      (name.includes('a league') && league.key === 'a-league') ||
      (name.includes('scottish') && league.key === 'scottish-prem');
    if (!nameOk) return false;
    if (!country) return true;
    return (
      !leagueCountry ||
      leagueCountry === country ||
      leagueCountry.includes(country) ||
      country.includes(leagueCountry)
    );
  });
  return match?.leagueId ?? null;
}

async function readPrebuiltMatrixFile(
  seasonYear: number,
  timeframe: SoccerDvpTimeframe
): Promise<{
  timeframe?: SoccerDvpTimeframe;
  opponentsSampled?: number;
  roles?: SoccerDvpApiResponse['roles'];
  opponents?: Array<NonNullable<SoccerDvpApiResponse['opponent']>>;
  note?: string;
} | null> {
  const filePath = path.join(
    process.cwd(),
    'data',
    `soccer-dvp-premier-league-${seasonYear}${prebuiltSuffix(timeframe)}.json`
  );
  try {
    const raw = await readFile(filePath, 'utf8');
    return JSON.parse(raw) as {
      timeframe?: SoccerDvpTimeframe;
      opponentsSampled?: number;
      roles?: SoccerDvpApiResponse['roles'];
      opponents?: Array<NonNullable<SoccerDvpApiResponse['opponent']>>;
      note?: string;
    };
  } catch {
    return null;
  }
}

async function readPrebuiltPremierLeagueDvp(
  opponentName: string,
  opponentHref: string,
  timeframe: SoccerDvpTimeframe
): Promise<SoccerDvpApiResponse | null> {
  const seasonYear = getCurrentSoccerSeasonYear();
  const matrix =
    (await readPrebuiltMatrixFile(seasonYear, timeframe)) ??
    (await readPrebuiltMatrixFile(seasonYear - 1, timeframe));
  if (!matrix?.opponents?.length) return null;

  const target = normalizeDvpTeamName(opponentName || opponentHref);
  const opponent =
    matrix.opponents.find((row) => normalizeDvpTeamName(row.name) === target) ??
    matrix.opponents.find((row) => {
      const name = normalizeDvpTeamName(row.name);
      return Boolean(target && (name.includes(target) || target.includes(name)));
    }) ??
    null;
  if (!opponent) return null;
  return {
    mode: 'league',
    competitionLabel: 'England · Premier League',
    timeframe: matrix.timeframe ?? timeframe,
    opponentsSampled: matrix.opponentsSampled ?? matrix.opponents.length,
    opponents: matrix.opponents.map((row) => row.name).sort((a, b) => a.localeCompare(b)),
    roles: matrix.roles ?? [],
    opponent,
    note: matrix.note,
  };
}

export async function GET(request: NextRequest) {
  const opponentName = request.nextUrl.searchParams.get('opponentName')?.trim() || '';
  const opponentHref = request.nextUrl.searchParams.get('opponentHref')?.trim() || '';
  const competitionName = request.nextUrl.searchParams.get('competitionName')?.trim() || '';
  const competitionCountry = request.nextUrl.searchParams.get('competitionCountry')?.trim() || '';
  const leagueId = resolveLeagueId(
    request.nextUrl.searchParams.get('leagueId'),
    competitionName,
    competitionCountry
  );
  const timeframe = parseTimeframe(request.nextUrl.searchParams.get('timeframe'));
  const seasonRaw = request.nextUrl.searchParams.get('season');
  const seasonYear = seasonRaw
    ? Number.parseInt(seasonRaw, 10)
    : currentSoccerClubSeasonYear();

  if (!competitionName && leagueId == null) {
    return NextResponse.json({ error: 'Missing competitionName or leagueId' }, { status: 400 });
  }
  if (!opponentName && !opponentHref) {
    return NextResponse.json({ error: 'Pass opponentName or opponentHref' }, { status: 400 });
  }

  try {
    // Preferred path: API-Football Redis matrices for every domestic (not Prem-only).
    if (leagueId != null) {
      const league = soccerClubLeagueById(leagueId);
      const afResult = await buildSoccerRoleDvpFromAf({
        leagueId,
        opponentName,
        opponentHref,
        competitionName: league?.name || competitionName || 'League',
        competitionCountry: league?.country || competitionCountry || null,
        timeframe,
        seasonYear: Number.isFinite(seasonYear) ? seasonYear : undefined,
      });
      if (afResult.mode === 'league' && afResult.opponent) {
        return NextResponse.json(afResult satisfies SoccerDvpApiResponse);
      }
      // Keep empty AF response when we know the league — don't fall back to Soccerway Prem noise.
      if (afResult.opponentsSampled > 0 || afResult.opponents.length > 0) {
        return NextResponse.json(afResult satisfies SoccerDvpApiResponse);
      }
    }

    const isPrebuiltPremierLeague =
      (leagueId === 39 ||
        (competitionName.trim().toLowerCase() === 'premier league' &&
          (!competitionCountry || competitionCountry.trim().toLowerCase() === 'england'))) &&
      leagueId !== 140;
    if (isPrebuiltPremierLeague) {
      const prebuilt = await readPrebuiltPremierLeagueDvp(opponentName, opponentHref, timeframe);
      if (prebuilt) return NextResponse.json(prebuilt satisfies SoccerDvpApiResponse);
    }

    const result = await buildSoccerRoleDvp({
      opponentName,
      opponentHref,
      competitionName: competitionName || 'Premier League',
      competitionCountry: competitionCountry || null,
      timeframe,
    });
    return NextResponse.json(result satisfies SoccerDvpApiResponse);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to build soccer DVP';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
