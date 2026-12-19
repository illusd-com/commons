import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const APP_EXACT = new Set(['/chats', '/friends', '/communities', '/discover', '/me', '/settings', '/admin', '/notifications', '/onboarding', '/scan', '/official', '/verify']);
const APP_TREES = ['/chat/', '/community/', '/add/', '/official/', '/u/'];

function isAppRoute(path: string) {
  if (APP_EXACT.has(path)) return true;
  return APP_TREES.some((prefix) => path.startsWith(prefix));
}

function secure(response: NextResponse, csp: string) {
  response.headers.set('Content-Security-Policy', csp);
  response.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  return response;
}

export function middleware(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self' https://accounts.google.com",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
  const path = request.nextUrl.pathname;
  if (isAppRoute(path) && !request.cookies.get('commons_session')?.value) {
    return secure(NextResponse.redirect(new URL('/', request.url)), csp);
  }
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('content-security-policy', csp);
  return secure(NextResponse.next({ request: { headers: requestHeaders } }), csp);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
