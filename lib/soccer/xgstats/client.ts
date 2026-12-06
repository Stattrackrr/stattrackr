const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

const BASE = 'https://xgstats.com';

export async function fetchXgstatsHtml(pathOrUrl: string): Promise<{ status: number; url: string; html: string }> {
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${BASE}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
  const res = await fetch(url, {
    headers: {
      'user-agent': UA,
      accept: 'text/html,application/xhtml+xml',
      'accept-language': 'en-US,en;q=0.9',
    },
    redirect: 'follow',
    cache: 'no-store',
  });
  const html = await res.text();
  return { status: res.status, url: res.url, html };
}

export function xgstatsPlayerUrl(id: string, slug: string): string {
  return `${BASE}/players/${id}/${slug}`;
}

export function xgstatsLeagueUrl(slug: string): string {
  return `${BASE}/leagues/${slug}`;
}

export function xgstatsTeamUrl(slug: string): string {
  return `${BASE}/teams/${slug}`;
}

export function xgstatsStatsUrl(): string {
  return `${BASE}/stats`;
}

/** Run async work over items with limited concurrency. */
export async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, concurrency) }, async () => {
    while (true) {
      const i = next;
      next += 1;
      if (i >= items.length) return;
      out[i] = await fn(items[i]!, i);
    }
  });
  await Promise.all(workers);
  return out;
}
