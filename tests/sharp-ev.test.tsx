import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SharpEvBadge } from '@/components/SharpEvBadge';
import { evBooksFromGame, evBooksFromLines, sharpEv } from '@/lib/sharpEv';

const ou = (line: string, over: string, under: string, kind = 'ou') => ({ line, over, under, kind });
type Prop = { name: string; lines: ReturnType<typeof ou>[] };
const props = (...books: Prop[]) => evBooksFromLines(books, (b) => b.lines);
const book = (name: string, ...lines: ReturnType<typeof ou>[]): Prop => ({ name, lines });
const text = (html: string) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, '|');

describe('sharpEv', () => {
  it('compares the average Australian price with the margin-free sharp price', () => {
    // Pinnacle 1.909 both ways = 50/50. Over avg (2.10 + 2.00) / 2 = 2.05 → +2.5%; under avg 1.80 → -10%.
    const r = sharpEv(
      props(book('pinnacle', ou('24.5', '-110', '-110')), book('sportsbet', ou('24.5', '+110', '-125')), book('tab', ou('24.5', '+100', '-125'))),
      24.5
    )!;
    expect(r.sides[0].ev).toBeCloseTo(0.025, 6);
    expect(r.sides[1].ev).toBeCloseTo(-0.1, 6);
    expect(r).toMatchObject({ line: 24.5, books: 2, sharp: ['Pinnacle'] });
  });

  it('ignores over-only milestones, US books and other lines', () => {
    const r = sharpEv(
      props(
        book('pinnacle', ou('24.5', '-110', '-110')),
        book('sportsbet', ou('24.5', '-110', '-110')),
        book('bet365_au', ou('24.5', '-110', '-110')),
        book('tab', ou('24.5', '+300', 'N/A', 'milestone')),
        book('neds', ou('25.5', '+150', '-190')),
        book('draftkings', ou('24.5', '+150', '-190'))
      ),
      24.5
    )!;
    expect(r.books).toBe(2);
    expect(r.sides[0].avgOdds).toBeCloseTo(1.909, 3);
  });

  it('uses the nearest line the sharp book prices and says which', () => {
    const lines = [ou('2.5', '-110', '-110'), ou('4.5', '+200', '-250')];
    expect(sharpEv(props(book('pinnacle', ...lines), book('tab', ...lines), book('betr', ...lines)), 1.5)?.line).toBe(2.5);
  });

  it('shows nothing without a trustworthy sharp price or enough books', () => {
    const l = ou('24.5', '-110', '-110');
    expect(sharpEv(props(book('sportsbet', l), book('tab', l)), 24.5)).toBeNull();
    expect(sharpEv(props(book('pinnacle', l), book('tab', l)), 24.5)).toBeNull();
    expect(sharpEv(props(book('pinnacle', ou('24.5', '+120', 'N/A')), book('tab', l), book('betr', l)), 24.5)).toBeNull();
    // Betfair at 4.8% a side is its sportsbook or an empty exchange.
    expect(sharpEv(props(book('Betfair', l), book('tab', l), book('betr', l)), 24.5)).toBeNull();
    const exchange = ou('24.5', '-102', '+100');
    expect(sharpEv(props(book('Betfair', exchange), book('tab', l), book('betr', l)), 24.5)?.sharp).toEqual(['Betfair']);
    // Sides swapped on the sharp row.
    const fav = ou('24.5', '-300', '+240');
    expect(sharpEv(props(book('pinnacle', ou('24.5', '+260', '-320')), book('tab', fav), book('betr', fav)), 24.5)).toBeNull();
  });

  it('reads moneyline, alternate spreads and totals from game rows', () => {
    const row = (name: string) => ({
      name,
      H2H: { home: '-150', away: '+130' },
      Spread: ou('-3.5', '-110', '-110'),
      SpreadLines: [ou('-3.5', '-110', '-110'), ou('-5.5', '+140', '-165')],
      Total: ou('221.5', '-110', '-110'),
    });
    const books = [row('Pinnacle'), row('SportsBet'), row('Dabble AU')];
    expect(sharpEv(evBooksFromGame(books, 'h2h'), null)).toMatchObject({ line: null, books: 2 });
    expect(sharpEv(evBooksFromGame(books, 'spread'), -5.5)?.line).toBe(-5.5);
    expect(sharpEv(evBooksFromGame(books, 'total'), 221.5)?.line).toBe(221.5);
  });
});

describe('SharpEvBadge', () => {
  const side = (ev: number) => ({ ev, avgOdds: 1.9, fairOdds: 1.95 });
  const result = { line: -3.5, sides: [side(0.0213), side(-0.0651)] as [ReturnType<typeof side>, ReturnType<typeof side>], books: 9, sharp: ['Pinnacle'] };
  it('labels both sides, signs and colours the EV', () => {
    const html = renderToString(<SharpEvBadge result={result} market="spread" home="SAC" away="UTA" />);
    expect(text(html)).toMatch(/Avg EV vs sharp.*SAC -3\.5.*\+2\.1%.*UTA \+3\.5.*−6\.5%/);
    expect(html).toContain('text-green-600');
    expect(html).toContain('text-red-600');
  });
  it('puts the away team first when it is the selected team', () => {
    expect(text(renderToString(<SharpEvBadge result={result} market="spread" home="SAC" away="UTA" awayFirst />))).toMatch(/UTA.*SAC/);
  });
  it('shows the same figures on the phone line', () => {
    expect(text(renderToString(<SharpEvBadge result={result} market="spread" home="SAC" away="UTA" inline />))).toMatch(/Avg EV vs sharp.*SAC -3\.5.*\+2\.1%.*UTA \+3\.5.*−6\.5%/);
  });
  it('renders nothing without a result', () => {
    expect(renderToString(<SharpEvBadge result={null} market="total" />)).toBe('');
  });
});
