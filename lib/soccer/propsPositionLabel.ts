/**
 * Client-safe soccer props-page position line (NBA/NBL "POS - ROLE" style).
 */

export type SoccerMappedRoleId =
  | 'fullback'
  | 'cb'
  | 'midfield'
  | 'winger'
  | 'striker'
  | 'goalkeeper';

const SOCCER_ROLE_LABELS: Record<SoccerMappedRoleId, string> = {
  fullback: 'FB',
  cb: 'CB',
  midfield: 'MID',
  winger: 'WING',
  striker: 'ST',
  goalkeeper: 'GK',
};

/** Full words for dashboard / props position line. */
const SOCCER_ROLE_FULL_LABELS: Record<SoccerMappedRoleId, string> = {
  fullback: 'Fullback',
  cb: 'Centre Back',
  midfield: 'Midfield',
  winger: 'Winger',
  striker: 'Striker',
  goalkeeper: 'Goalkeeper',
};

/** Map stored AF/detailed codes → Defense VS Position bucket. */
export function soccerMappedRoleFromPosition(
  value: string | null | undefined
): SoccerMappedRoleId | null {
  const code = String(value || '').trim().toUpperCase();
  if (!code) return null;
  if (code === 'G' || code === 'GK' || code.includes('GOAL')) return 'goalkeeper';
  if (code === 'LW' || code === 'RW' || code === 'W' || code.includes('WING')) return 'winger';
  if (
    code === 'ST' ||
    code === 'FWD' ||
    code === 'FW' ||
    code === 'CF' ||
    code === 'F' ||
    code.includes('ATTACK') ||
    code.includes('FORWARD') ||
    code.includes('STRIKER')
  ) {
    return 'striker';
  }
  if (
    code === 'CAM' ||
    code === 'AM' ||
    code === 'CDM' ||
    code === 'DM' ||
    code === 'CM' ||
    code === 'LM' ||
    code === 'RM' ||
    code === 'MID' ||
    code === 'M' ||
    code.includes('MID')
  ) {
    return 'midfield';
  }
  if (
    code === 'LB' ||
    code === 'LWB' ||
    code === 'RB' ||
    code === 'RWB' ||
    code === 'FB' ||
    code === 'WB' ||
    code.includes('BACK')
  ) {
    return 'fullback';
  }
  if (code === 'CB' || code === 'DEF' || code === 'D' || code.includes('DEFEN')) return 'cb';
  return null;
}

/** Normalize AF roster position codes / words to a short props label. */
export function formatSoccerRosterPosition(raw: string | null | undefined): string | null {
  const original = String(raw || '').trim();
  if (!original) return null;
  const upper = original.toUpperCase();
  const compact = upper.replace(/[^A-Z]/g, '');
  if (
    compact === 'G' ||
    compact === 'GK' ||
    upper.includes('GOAL')
  ) {
    return 'GK';
  }
  if (
    compact === 'D' ||
    compact === 'DEF' ||
    compact === 'CB' ||
    compact === 'LB' ||
    compact === 'RB' ||
    compact === 'LWB' ||
    compact === 'RWB' ||
    compact === 'FB' ||
    compact === 'WB' ||
    upper.includes('DEFEN') ||
    upper.includes('BACK')
  ) {
    if (compact === 'LB' || compact === 'RB' || compact === 'LWB' || compact === 'RWB' || compact === 'FB' || compact === 'WB') {
      return compact;
    }
    if (compact === 'CB') return 'CB';
    return 'D';
  }
  if (
    compact === 'M' ||
    compact === 'MID' ||
    compact === 'CM' ||
    compact === 'CDM' ||
    compact === 'CAM' ||
    compact === 'DM' ||
    compact === 'AM' ||
    upper.includes('MID')
  ) {
    if (compact === 'CM' || compact === 'CDM' || compact === 'CAM' || compact === 'DM' || compact === 'AM') {
      return compact;
    }
    return 'M';
  }
  if (
    compact === 'F' ||
    compact === 'FW' ||
    compact === 'FWD' ||
    compact === 'ST' ||
    compact === 'CF' ||
    compact === 'LW' ||
    compact === 'RW' ||
    compact === 'W' ||
    upper.includes('ATTACK') ||
    upper.includes('FORWARD') ||
    upper.includes('STRIKER') ||
    upper.includes('WING')
  ) {
    if (compact === 'LW' || compact === 'RW' || compact === 'ST' || compact === 'CF' || compact === 'FW') {
      return compact;
    }
    return 'F';
  }
  return compact || original;
}

/** Defense-tab role short label (fullback → FB, …). */
export function formatSoccerPropsRoleLabel(role: string | null | undefined): string | null {
  const key = String(role || '')
    .trim()
    .toLowerCase();
  if (!key) return null;
  if (!(key in SOCCER_ROLE_LABELS)) return null;
  return SOCCER_ROLE_LABELS[key as SoccerMappedRoleId] || null;
}

/** AFL/NBA-style "D - CB" under the player name on the props list. */
export function formatSoccerPropsPositionLabel(
  position: string | null | undefined,
  role: string | null | undefined
): string | null {
  const pos = formatSoccerRosterPosition(position);
  const roleLabel = formatSoccerPropsRoleLabel(role);
  if (pos && roleLabel) return `${pos} - ${roleLabel}`;
  return pos || roleLabel || null;
}

/**
 * Display: "Position - Centre Back" using the mapped Defense bucket name.
 */
export function formatSoccerMappedPositionLabel(
  position: string | null | undefined
): string | null {
  const raw = String(position || '').trim();
  if (!raw) return null;
  const role = soccerMappedRoleFromPosition(raw);
  const mapped = role ? SOCCER_ROLE_FULL_LABELS[role] : null;
  if (mapped) return `Position - ${mapped}`;
  const pos = formatSoccerRosterPosition(raw) || raw.toUpperCase();
  return pos ? `Position - ${pos}` : null;
}
