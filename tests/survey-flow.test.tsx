// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Plain <img> instead of next/image's optimiser, which needs a running Next server.
vi.mock('next/image', () => ({
  default: ({ priority: _p, fill: _f, unoptimized: _u, ...props }: Record<string, unknown>) => <img {...(props as object)} />,
}));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const { default: HomeQuizLanding } = await import('@/components/HomeQuizLanding');

const TOP_PROP = {
  sport: 'nba',
  playerName: 'Real Top Player',
  team: 'MIN',
  opponent: 'LAL',
  market: 'Points',
  line: 20.5,
  overPrice: 1.9,
  bookmaker: 'sportsbet',
  gameDate: null,
  headshotUrl: null,
  last10: { hits: 9, total: 10 },
  last5: { hits: 5, total: 5 },
  seasonAvg: 22,
  last10Avg: 25,
  opponentRank: 28,
  opponentFieldSize: 30,
  keyStat: { label: 'Usage', value: 27.4, suffix: '%' },
  upcoming: true,
  games: [25, 21, 30, 19, 26, 24, 28, 22, 27, 31].map((value) => ({ date: null, opponent: 'LAL', value })),
};

/** JSON bodies of POSTs (survey saves, email-board); GETs have no body. */
function postBodies() {
  return fetchMock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.body)
    .map(([, init]) => JSON.parse((init as RequestInit).body as string));
}

let container: HTMLDivElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn<(url: string, init?: RequestInit) => Promise<Response>>>;
const onStartPro = vi.fn();
const onContinueFree = vi.fn();

function byText(text: string, selector = 'button'): HTMLElement {
  const el = [...container.querySelectorAll<HTMLElement>(selector)].find((node) => {
    // Answer buttons start with a letter badge ("A", "B"…), so also match on the end.
    const label = node.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    return label.startsWith(text) || /^[A-F]/.test(label) && label.slice(1) === text;
  });
  if (!el) throw new Error(`No ${selector} starting with "${text}"`);
  return el;
}

async function click(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function typeInto(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function answerSurvey() {
  await click(byText('Continue'));
  for (const answer of ['NBA', 'Every day', 'Player form', 'Most of the time', 'Finding the stats that matter', 'Ads']) {
    await click(byText(answer));
    await advance(250);
  }
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  sessionStorage.clear();
  fetchMock = vi.fn(async (url: string) =>
    url.startsWith('/api/home-survey/board-preview')
      ? new Response(JSON.stringify({ generatedAt: '', props: [TOP_PROP] }))
      : new Response(JSON.stringify({ id: '99999999-2222-4333-8444-555555555555', ok: true }))
  );
  vi.stubGlobal('fetch', fetchMock);
  onStartPro.mockClear();
  onContinueFree.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<HomeQuizLanding onSignIn={() => undefined} onStartPro={onStartPro} onContinueFree={onContinueFree} />);
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('survey → board → plan, no email screen', () => {
  it('goes from question 6 to "Building your board" with no email box', async () => {
    await answerSurvey();
    expect(container.textContent).toContain('Building your board');
    expect(container.querySelector('input[type="email"]')).toBeNull();
    expect(container.textContent).not.toContain('Enter your email to continue');
  });

  it('then shows the personalised board, price and Start Pro above the Pro vs Free table', async () => {
    await answerSurvey();
    await advance(1600);

    const text = container.textContent ?? '';
    expect(text).toContain('Your NBA board');
    expect(text).toContain('Unlock with Pro');
    expect(text).toContain('L10'); // the "Player form" column they asked for
    expect(text).toContain('$20');
    expect(container.querySelector('input[type="email"]')).toBeNull(); // email box is optional and closed

    const startPro = byText('Start Pro');
    const tableRow = [...container.querySelectorAll('div')].find((d) => d.textContent?.trim() === 'Props board')!;
    const price = [...container.querySelectorAll('p')].find((p) => p.textContent?.startsWith('$20'))!;
    expect(startPro.compareDocumentPosition(tableRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(price.compareDocumentPosition(tableRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('records survey progress without ever sending an email', async () => {
    await answerSurvey();
    await advance(1600);
    const bodies = postBodies();
    const saves = bodies.filter((b) => 'step' in b);
    expect(saves.map((b) => b.step)).toContain('q6');
    expect(saves.map((b) => b.step)).toContain('offer');
    expect(saves.every((b) => !b.email)).toBe(true);
  });

  it('Start Pro goes to checkout with no email, and records the choice', async () => {
    await answerSurvey();
    await advance(1600);
    await click(byText('Start Pro'));
    expect(onStartPro).toHaveBeenCalledWith(
      'monthly',
      undefined,
      expect.objectContaining({ sports: ['nba'], stats: ['form'] })
    );
    await advance(10);
    const bodies = postBodies();
    expect(bodies.some((b) => b.planChoice === 'pro')).toBe(true);
  });

  it('"Unlock with Pro" on the board also starts Pro', async () => {
    await answerSurvey();
    await advance(1600);
    await click(byText('Unlock with Pro'));
    expect(onStartPro).toHaveBeenCalledTimes(1);
  });

  it("shows today's real top prop and its player dashboard for the sport they picked", async () => {
    await answerSurvey();
    await advance(1600);
    await advance(10); // let the board-preview fetch resolve
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/home-survey/board-preview?sports=nba')).toBe(true);
    const text = container.textContent ?? '';
    expect(text).toContain('Real Top Player');
    expect(text).toContain('Points O 20.5');
    expect(text).toContain('Top prop dashboard');
    expect(text).toContain('Over 20.5 Points');
    expect(text).toContain("Today's top prop for each sport you picked");
    // Start Pro still comes before the Pro vs Free table.
    const startPro = byText('Start Pro');
    const tableRow = [...container.querySelectorAll('div')].find((d) => d.textContent?.trim() === 'Props board')!;
    expect(startPro.compareDocumentPosition(tableRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('Create free account goes to the sign-up form', async () => {
    await answerSurvey();
    await advance(1600);
    await click(byText('Create free account'));
    expect(onContinueFree).toHaveBeenCalledWith(undefined);
  });

  it('"Email me my board" posts the lead and hands the email to the free sign-up', async () => {
    await answerSurvey();
    await advance(1600);
    await click(byText('Not ready? Email me my board'));
    const input = container.querySelector<HTMLInputElement>('#board-email')!;
    await typeInto(input, 'lead@example.com');
    await act(async () => {
      input.form!.requestSubmit();
    });
    await advance(10);

    const call = fetchMock.mock.calls.find(([url]) => url === '/api/home-survey/email-board')!;
    const body = JSON.parse((call[1] as RequestInit).body as string);
    expect(body).toMatchObject({ email: 'lead@example.com', sports: ['nba'], stats: ['form'] });
    expect(body.visitorId).toBe(sessionStorage.getItem('stattrackr_survey_visitor'));
    expect(container.textContent).toContain('Sent! Check your inbox');

    await click(byText('Create free account'));
    expect(onContinueFree).toHaveBeenCalledWith('lead@example.com');
  });
});

describe('reopening the plan page', () => {
  it('a board link from the email opens the plan page with those answers', async () => {
    act(() => root.unmount());
    window.history.replaceState(null, '', '/home?board=1&sports=afl&stats=ai&v=11111111-2222-4333-8444-555555555555');
    root = createRoot(container);
    await act(async () => {
      root.render(<HomeQuizLanding onSignIn={() => undefined} onStartPro={onStartPro} onContinueFree={onContinueFree} />);
    });
    expect(container.textContent).toContain('Your AFL board');
    // The AI pick shows a usage-style column in the board header, not "Model".
    const header = [...container.querySelectorAll('span')].find((el) => el.textContent === 'Player · prop')!.parentElement!;
    expect(header.textContent).toMatch(/CBA %|Usage/); // AFL board: CBA %; once live NBA data lands: Usage
    expect(header.textContent).not.toContain('Model');
    expect(sessionStorage.getItem('stattrackr_survey_visitor')).toBe('11111111-2222-4333-8444-555555555555');
    expect(window.location.search).toBe('');
  });

  it('cancelling on Stripe reopens the plan page even with no survey email', async () => {
    act(() => root.unmount());
    sessionStorage.setItem(
      'stattrackr_quiz_resume',
      JSON.stringify({ email: null, answers: { sports: ['soccer'], stats: ['form'] }, cycle: 'monthly' })
    );
    window.history.replaceState(null, '', '/home?checkout=cancelled&plan=monthly');
    root = createRoot(container);
    await act(async () => {
      root.render(<HomeQuizLanding onSignIn={() => undefined} onStartPro={onStartPro} onContinueFree={onContinueFree} />);
    });
    expect(container.textContent).toContain('Your Soccer board');
    expect(window.location.search).toBe('');
  });
});
