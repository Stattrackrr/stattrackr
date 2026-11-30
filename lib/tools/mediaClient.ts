/**
 * Client-safe image helpers for the tools board (no fs / Node APIs).
 */

import { nbaTeamLogoUrl } from '@/lib/nba/dash/teams';
import { nflPlayerHeadshotUrl } from '@/lib/nfl/headshots';
import { nflTeamLogoUrl } from '@/lib/nfl/teams';
import { nblTeamLogoUrl } from '@/lib/nblTeamCanonical';

/** Client-safe NBA logo resolve when the API omitted image URLs. */
export function clientNbaLogo(name: string | null | undefined): string | null {
  return nbaTeamLogoUrl(String(name || '').trim()) || null;
}

/** Client-safe NFL logo resolve when the API omitted image URLs. */
export function clientNflLogo(name: string | null | undefined): string | null {
  return nflTeamLogoUrl(String(name || '').trim()) || null;
}

/** Client-safe NFL headshot when the API omitted image URLs. */
export function clientNflHeadshot(name: string | null | undefined): string | null {
  return nflPlayerHeadshotUrl(String(name || '').trim()) || null;
}

/** Client-safe NBL crest when the API omitted image URLs. */
export function clientNblLogo(name: string | null | undefined): string | null {
  return nblTeamLogoUrl(String(name || '').trim()) || null;
}
