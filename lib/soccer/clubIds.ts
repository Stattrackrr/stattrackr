/** Synthetic Soccer dashboard hrefs for API-Football club teams. */

export const AF_TEAM_HREF_PREFIX = '/af/team/';

export function buildAfTeamHref(teamId: number | string): string {
  return `${AF_TEAM_HREF_PREFIX}${String(teamId).trim()}`;
}

export function isAfTeamHref(href: string | null | undefined): boolean {
  const value = String(href || '').trim().toLowerCase();
  return value.startsWith(AF_TEAM_HREF_PREFIX) || value.startsWith('af/team/');
}

export function parseAfTeamId(href: string | null | undefined): number | null {
  const value = String(href || '')
    .trim()
    .replace(/\/+$/, '');
  const m = value.match(/(?:^|\/)af\/team\/(\d+)$/i);
  if (!m) return null;
  const id = Number.parseInt(m[1], 10);
  return Number.isFinite(id) && id > 0 ? id : null;
}

export function isAfPlayerId(playerKey: string | null | undefined): boolean {
  return /^\d{2,10}$/.test(String(playerKey || '').trim());
}
