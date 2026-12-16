import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { createRedirectUrl } from '@/lib/auth/url';

// Never render query params here: this route once reflected them into HTML (XSS, #177) and looked up user
// emails for the redirect (#185). Only allowlisted values leave this function.
const PROVIDERS = new Set(['google', 'github', 'telegram']);
const ERROR_CODE = /^[a-z_]{1,64}$/;

export function GET(request: NextRequest) {
    const params = request.nextUrl.searchParams;
    const error = params.get('error')?.toLowerCase() ?? '';
    const provider = params.get('provider') ?? '';

    if (error === 'signup_disabled') return NextResponse.redirect(createRedirectUrl('/auth/signup-disabled', request));

    if (error === 'account_not_linked') {
        const target = new URLSearchParams({ account_exists: 'true', provider: PROVIDERS.has(provider) ? provider : 'oauth' });
        return NextResponse.redirect(createRedirectUrl(`/login?${target}`, request));
    }

    const target = new URLSearchParams({ status: 'auth_error' });
    if (ERROR_CODE.test(error)) target.set('error', error);
    return NextResponse.redirect(createRedirectUrl(`/login?${target}`, request));
}
