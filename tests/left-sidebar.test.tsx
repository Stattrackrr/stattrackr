import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ usePathname: () => '/nba/research/dashboard', useRouter: () => ({ push: () => {} }) }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('../contexts/ThemeContext', () => ({ useTheme: () => ({ theme: 'Dark', setTheme: () => {}, isDark: true }) }));

import LeftSidebar from '@/components/LeftSidebar';

describe('LeftSidebar', () => {
  const html = renderToString(
    <LeftSidebar oddsFormat="decimal" setOddsFormat={() => {}} username="Test User" isPro onSubscriptionClick={() => {}} onSignOutClick={() => {}} />
  );
  it('scrolls the menu on short screens instead of running under the profile card', () => {
    expect(html).toMatch(/<nav class="[^"]*min-h-0[^"]*overflow-y-auto/);
  });
  it('keeps every section, with referrals only in the profile menu', () => {
    for (const label of ['Sports', 'More features', 'Props', 'Tools', 'Picks', 'Test User', 'Settings']) expect(html).toContain(label);
    expect(html).not.toContain('Refer a friend');
  });
});
