import type { XgstatsShot } from '@/lib/soccer/xgstats/types';

function attr(attrs: string, name: string): string | null {
  const am = attrs.match(new RegExp(`\\b${name}="([^"]*)"`, 'i'));
  return am ? am[1] : null;
}

function num(v: string | null): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function decodeHtml(s: string): string {
  return s
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');
}

/** "40' goal · xG 0.62 · vs Leeds United" / "... · vs Crystal Palace · for Liverpool FC" */
export function parseOpponentFromTitle(title: string | null): string | null {
  if (!title) return null;
  const m = title.match(/\bvs\s+(.+?)(?:\s+·\s+for\s+|$)/i);
  if (!m?.[1]) return null;
  return m[1].trim() || null;
}

export function parseXgstatsShotsFromHtml(html: string): XgstatsShot[] {
  const shots: XgstatsShot[] = [];
  const fullRe =
    /<(circle|use)\b([^>]*\bclass="[^"]*\bshot\b[^"]*"[^>]*)>(?:\s*<title>([\s\S]*?)<\/title>)?\s*<\/\1>/gi;
  let fm: RegExpExecArray | null;
  while ((fm = fullRe.exec(html))) {
    const attrs = fm[2] || '';
    const title = fm[3] ? decodeHtml(fm[3]) : null;

    const cxRaw = attr(attrs, 'cx');
    const cyRaw = attr(attrs, 'cy');
    const xRaw = attr(attrs, 'x');
    const yRaw = attr(attrs, 'y');
    const w = num(attr(attrs, 'width'));
    const h = num(attr(attrs, 'height'));

    let x = num(cxRaw);
    let y = num(cyRaw);
    if (x == null && xRaw != null) {
      const ox = num(xRaw);
      x = ox != null && w != null ? Number((ox + w / 2).toFixed(4)) : ox;
    }
    if (y == null && yRaw != null) {
      const oy = num(yRaw);
      y = oy != null && h != null ? Number((oy + h / 2).toFixed(4)) : oy;
    }
    if (x == null || y == null) continue;

    const outcome = attr(attrs, 'data-outcome') || 'unknown';
    shots.push({
      x,
      y,
      outcome,
      situation: attr(attrs, 'data-situation'),
      body: attr(attrs, 'data-body'),
      season: attr(attrs, 'data-season'),
      club: attr(attrs, 'data-club'),
      league: attr(attrs, 'data-league'),
      box: attr(attrs, 'data-box'),
      xg: num(attr(attrs, 'data-xg')),
      title,
      opponent: parseOpponentFromTitle(title),
    });
  }
  return shots;
}

export function extractXgstatsPlayerLinks(html: string): Array<{ id: string; slug: string; href: string }> {
  const out: Array<{ id: string; slug: string; href: string }> = [];
  const seen = new Set<string>();
  const re = /href="(\/players\/(\d+)\/([^"#?]+))"/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const href = m[1]!;
    const id = m[2]!;
    const slug = m[3]!;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, slug, href });
  }
  return out;
}

export function extractXgstatsTeamLinks(html: string): Array<{ slug: string; href: string }> {
  const out: Array<{ slug: string; href: string }> = [];
  const seen = new Set<string>();
  const re = /href="(\/teams\/([^"#?]+))"/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const href = m[1]!;
    const slug = m[2]!;
    if (seen.has(slug)) continue;
    seen.add(slug);
    out.push({ slug, href });
  }
  return out;
}
