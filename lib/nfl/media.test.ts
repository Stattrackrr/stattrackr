import { describe, expect, it } from 'vitest';
import { nflPlayerHeadshotUrl, resolveNflEspnAthleteId } from './headshots';
import { nflTeamLogoUrl, resolveNflClub } from './teams';

describe('nfl team logos', () => {
  it('resolves common book labels', () => {
    expect(resolveNflClub('Kansas City Chiefs')?.code).toBe('KC');
    expect(resolveNflClub('LA Rams')?.code).toBe('LAR');
    expect(resolveNflClub('JAC')?.code).toBe('JAX');
    expect(resolveNflClub('WSH')?.code).toBe('WSH');
    expect(nflTeamLogoUrl('Buffalo Bills')).toBe('https://a.espncdn.com/i/teamlogos/nfl/500/buf.png');
  });
});

describe('nfl player headshots', () => {
  it('resolves full and abbreviated names', () => {
    expect(resolveNflEspnAthleteId('Patrick Mahomes')).toBe('3139477');
    expect(resolveNflEspnAthleteId('P Mahomes')).toBe('3139477');
    expect(resolveNflEspnAthleteId('A.J. Brown')).toBe('4047646');
    expect(resolveNflEspnAthleteId('AJ Brown')).toBe('4047646');
    expect(nflPlayerHeadshotUrl('Jerry Jeudy')).toBe(
      'https://a.espncdn.com/i/headshots/nfl/players/full/4241463.png'
    );
  });

  it('does not map team nicknames to players', () => {
    expect(resolveNflEspnAthleteId('Chiefs')).toBeNull();
    expect(resolveNflEspnAthleteId('Bills')).toBeNull();
  });
});
