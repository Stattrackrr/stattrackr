import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export function proxy(request: NextRequest) {
  // Don't redirect webhook endpoints - Stripe needs them to work without redirects
  if (request.nextUrl.pathname.startsWith('/api/webhooks/')) {
    return NextResponse.next();
  }

  if (request.nextUrl.pathname === '/nba' || request.nextUrl.pathname === '/nba/') {
    const destination = request.nextUrl.clone();
    destination.pathname = '/nba/research/dashboard';
    return NextResponse.redirect(destination);
  }

  if (request.nextUrl.pathname.startsWith('/world-cup')) {
    const destination = request.nextUrl.clone();
    destination.pathname = '/home';
    destination.search = '';
    return NextResponse.redirect(destination);
  }

  const sport = request.nextUrl.searchParams.get('sport');
  if (sport === 'world-cup' || sport === 'worldcup') {
    const destination = request.nextUrl.clone();
    destination.searchParams.set('sport', 'all');
    return NextResponse.redirect(destination);
  }

  // Create response
  const response = NextResponse.next();

  const forwardedProto = request.headers.get('x-forwarded-proto');
  const isHttps =
    request.nextUrl.protocol === 'https:' || forwardedProto === 'https';

  // Security headers
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-XSS-Protection', '1; mode=block');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), interest-cohort=()'
  );

  const supabaseConnectSrc = (() => {
    const sources = new Set<string>([
      'https://*.supabase.co',
      'wss://*.supabase.co',
      'https://*.supabase.net',
      'wss://*.supabase.net',
    ]);
    const raw = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (raw) {
      try {
        const origin = new URL(raw).origin;
        sources.add(origin);
        if (origin.startsWith('https://')) {
          sources.add(`wss://${new URL(raw).host}`);
        }
      } catch {
        // Ignore invalid env values; wildcards still apply.
      }
    }
    return Array.from(sources).join(' ');
  })();

  // Content Security Policy - adjust based on your needs
  const csp = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://js.stripe.com https://connect.facebook.net https://analytics.tiktok.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com https://analytics.tiktok.com data:",
    "img-src 'self' data: https: blob:",
    `connect-src 'self' ${supabaseConnectSrc} https://api.stripe.com https://stats.nba.com https://www.facebook.com https://*.facebook.com https://connect.facebook.net https://analytics.tiktok.com https://capig.stape.gl https://*.stape.gl https://ads.tiktok.com https://*.tiktok.com https://*.tiktokw.us`,
    "frame-src 'self' https://js.stripe.com https://hooks.stripe.com https://www.facebook.com https://connect.facebook.net",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self' https://www.facebook.com https://*.facebook.com",
    "frame-ancestors 'none'",
    // upgrade-insecure-requests on HTTP localhost makes the browser reload
    // assets over HTTPS, which the local Next server does not speak.
    ...(isHttps ? ['upgrade-insecure-requests'] : []),
  ].join('; ');

  response.headers.set('Content-Security-Policy', csp);

  // HSTS only on real HTTPS. Localhost is HTTP, and a cached HSTS policy
  // upgrades later visits to HTTPS so the dev server closes the connection.
  if (isHttps && process.env.NODE_ENV === 'production') {
    response.headers.set(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains; preload'
    );
  }

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static, _next/image
     * - favicon
     * - files under /images (tennis headshots, logos) — static, no proxy
     */
    '/((?!_next/static|_next/image|favicon.ico|images/).*)',
  ],
};
