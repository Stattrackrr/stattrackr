import { describe, expect, it } from 'vitest';
import { officialNblClubName } from '@/lib/nblTeamCanonical';

describe('officialNblClubName', () => {
  it('resolves the odds feed name "The Hawks"', () => {
    expect(officialNblClubName('The Hawks')).toBe('Illawarra Hawks');
    expect(officialNblClubName('the  Illawarra Hawks')).toBe('Illawarra Hawks');
  });

  it('still resolves the usual spellings and rejects other teams', () => {
    expect(officialNblClubName('Hawks')).toBe('Illawarra Hawks');
    expect(officialNblClubName('Sydney Kings')).toBe('Sydney Kings');
    expect(officialNblClubName('Atlanta Hawks')).toBeNull();
  });
});
