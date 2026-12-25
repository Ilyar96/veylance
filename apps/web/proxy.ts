import { NextResponse, type NextRequest } from 'next/server';

export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const publicPage = path === '/login' || path === '/register';
  const hasSession = request.cookies.get('veylance_session')?.value === '1';

  if (!hasSession && !publicPage) {
    return NextResponse.redirect(new URL('/login', request.url));
  }
  if (hasSession && publicPage) {
    return NextResponse.redirect(new URL('/', request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    '/((?!api(?:/|$)|socket\\.io(?:/|$)|_next(?:/|$)|favicon\\.ico$).*)',
  ],
};
