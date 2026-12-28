// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, sendMailMock } = vi.hoisted(() => {
  vi.stubEnv('BETTER_AUTH_URL', 'https://local.dev:3443');
  vi.stubEnv('BETTER_AUTH_SECRET', 'email-change-test-secret-0123456789abcdef');
  return {
    db: { user: [], account: [], session: [], verification: [] } as Record<string, Record<string, unknown>[]>,
    sendMailMock: vi.fn(),
  };
});

vi.mock('@/lib/prisma/prisma', () => {
  const prisma = {
    user: { findFirst: async ({ where }: { where: { username: string } }) => db.user.find(user => user.username === where.username) ?? null },
    usernameHistory: { findFirst: async () => null },
  };
  return { prisma, default: prisma };
});
vi.mock('better-auth/adapters/prisma', async () => {
  const { memoryAdapter } = await import('better-auth/adapters/memory');
  return { prismaAdapter: () => memoryAdapter(db) };
});
vi.mock('@/lib/mail', () => ({ sendMail: sendMailMock }));
vi.mock('@/lib/helpers/html', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/helpers/html')>()),
  renderComponentToHTML: (_component: unknown, props: { verificationUrl: string }) => Promise.resolve(props.verificationUrl),
}));

import { auth } from './auth';
import { hashPassword } from '@/lib/bcrypt';

const BASE_URL = 'https://local.dev:3443';
let cookie: string;
let testIP = 0;

function requestEmailChange(newEmail: string, sessionCookie = cookie) {
  return auth.handler(new Request(`${BASE_URL}/api/auth/change-email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', origin: BASE_URL, cookie: sessionCookie, 'x-forwarded-for': `192.0.2.${testIP}` },
    body: JSON.stringify({ newEmail, callbackURL: '/profile?tab=auth' }),
  }));
}

beforeEach(async () => {
  testIP++;
  vi.clearAllMocks();
  for (const rows of Object.values(db)) rows.length = 0;
  sendMailMock.mockResolvedValue({ success: true });
  const now = new Date();
  db.user.push({ id: 'user-1', name: 'Alice', email: 'alice@example.com', emailVerified: true, createdAt: now, updatedAt: now });
  db.account.push({
    id: 'account-1', accountId: 'user-1', userId: 'user-1', providerId: 'credential',
    password: await hashPassword('Test-password-123!'), createdAt: now, updatedAt: now,
  });
  const login = await auth.api.signInEmail({
    body: { email: 'alice@example.com', password: 'Test-password-123!' }, asResponse: true,
  });
  expect(login.status).toBe(200);
  cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
});

describe('Better Auth 1.7 compatibility', () => {
  it('keeps billing addresses out of session responses', async () => {
    Object.assign(db.user[0], { legalName: 'Alice Example', addressLine1: 'Main St 1', addressCity: 'Berlin', addressPostalCode: '10115', addressCountry: 'DE' });
    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(session?.user.legalName).toBe('Alice Example');
    for (const field of ['addressLine1', 'addressLine2', 'addressCity', 'addressState', 'addressPostalCode', 'addressCountry']) {
      expect(session?.user).not.toHaveProperty(field);
    }
  });

  it('leaves provider identity to Better Auth while preserving profile suggestions', async () => {
    const google = await auth.options.socialProviders.google.mapProfileToUser({ sub: 'google-subject', name: 'Alice Example', email: 'alice@example.com', picture: 'https://example.com/avatar.png', email_verified: true } as never);
    const github = await auth.options.socialProviders.github.mapProfileToUser({ id: 42, login: 'alice', name: 'Alice Example', email: 'alice@example.com', avatar_url: 'https://example.com/avatar.png' } as never);
    for (const profile of [google, github]) {
      expect(profile).not.toHaveProperty('id');
      expect(profile).toMatchObject({ name: 'Alice Example', oauthLegalNameSuggestion: 'Alice Example' });
    }
    // Account takeover guard: GitHub's real verified flag must survive, and no provider is trusted blindly.
    expect(github).not.toHaveProperty('emailVerified');
    expect(auth.options.account?.accountLinking).not.toHaveProperty('trustedProviders');
  });
});

describe('Profile updates through /update-user', () => {
  const updateUser = (body: Record<string, unknown>) => auth.handler(new Request(`${BASE_URL}/api/auth/update-user`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', origin: BASE_URL, cookie },
    body: JSON.stringify(body),
  }));

  it.each([
    ['an oversized legal name', { legalName: 'L'.repeat(201) }],
    ['an oversized name suggestion', { oauthLegalNameSuggestion: 'S'.repeat(201) }],
    ['an oversized postal code', { addressPostalCode: 'P'.repeat(41) }],
    ['an unknown country', { addressCountry: 'not-a-country' }],
    ['an oversized display name', { name: 'A'.repeat(256) }],
  ])('rejects %s', async (_name, body) => {
    const before = { ...db.user[0] };
    expect((await updateUser(body)).status).toBe(400);
    expect(db.user[0]).toEqual(before);
  });

  it('stores values inside the limits', async () => {
    expect((await updateUser({ legalName: 'Alice Example', addressCountry: 'DE' })).status).toBe(200);
    expect(db.user[0]).toMatchObject({ legalName: 'Alice Example', addressCountry: 'DE' });
  });
});

describe('Verified email changes', () => {
  it('creates a minimal account and resumes the original destination after email verification', async () => {
    const response = await auth.api.signUpEmail({
      body: { email: 'jane@example.com', name: 'jane-doe', password: 'Cedar9!RiverMosaic27', callbackURL: '/events/42/register' },
      asResponse: true,
    });
    expect(response.status).toBe(200);
    const mail = sendMailMock.mock.calls.find(([, subject]) => subject === 'Verify Your Email Address - Ventry');
    const link = new URL(mail?.[2] ?? "");
    expect(link.searchParams.get('callbackURL')).toBe('/events/42/register');
    const verified = await auth.handler(new Request(link));
    expect(verified.headers.get('location')).toBe('/events/42/register');
    const user = db.user.find(user => user.email === 'jane@example.com');
    expect(user?.username).toBe('jane-doe');
    expect(user?.emailVerified).toBe(true);
    expect(user?.legalName).toBeFalsy();
  });

  it('limits confirmation resends on the server', async () => {
    db.user[0].emailVerified = false;
    const resend = () => auth.handler(new Request(`${BASE_URL}/api/auth/send-verification-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', origin: BASE_URL, 'x-forwarded-for': `192.0.2.${testIP}` },
      body: JSON.stringify({ email: 'alice@example.com', callbackURL: '/profile' }),
    }));
    expect((await resend()).status).toBe(200);
    expect((await resend()).status).toBe(429);
  });

  it('requires confirmation from both inboxes before updating the email', async () => {
    const response = await requestEmailChange('new@example.com');
    expect(response.status).toBe(200);
    expect(db.user[0].email).toBe('alice@example.com');
    expect(sendMailMock).toHaveBeenCalledTimes(1);
    expect(sendMailMock.mock.calls[0][0]).toBe('alice@example.com');

    const confirmationURL = sendMailMock.mock.calls[0][2];
    const confirmation = await auth.handler(new Request(confirmationURL));
    expect(confirmation.status).toBe(302);
    expect(db.user[0].email).toBe('alice@example.com');
    expect(sendMailMock).toHaveBeenCalledTimes(2);
    expect(sendMailMock.mock.calls[1][0]).toBe('new@example.com');

    const verificationURL = sendMailMock.mock.calls[1][2];
    expect(new URL(verificationURL).searchParams.get('callbackURL')).toBe('/profile?tab=auth');
    const verification = await auth.handler(new Request(verificationURL));
    expect(verification.status).toBe(302);
    expect(verification.headers.get('location')).toBe('/profile?tab=auth');
    expect(db.user[0].email).toBe('new@example.com');
    expect(db.user[0].emailVerified).toBe(true);
  });

  it('rejects unauthenticated requests and invalid email addresses', async () => {
    expect((await requestEmailChange('new@example.com', '')).status).toBe(401);
    expect((await requestEmailChange('invalid')).status).toBe(400);
    expect(sendMailMock).not.toHaveBeenCalled();
    expect(db.user[0].email).toBe('alice@example.com');
  });

  it('does not send confirmation for an address already in use', async () => {
    db.user.push({ ...db.user[0], id: 'user-2', email: 'taken@example.com' });
    expect((await requestEmailChange('taken@example.com')).status).toBe(200);
    expect(sendMailMock).not.toHaveBeenCalled();
    expect(db.user[0].email).toBe('alice@example.com');
  });

  it('leaves the address unchanged when confirmation delivery fails', async () => {
    sendMailMock.mockResolvedValue({ success: false });
    expect((await requestEmailChange('new@example.com')).status).toBe(200);
    expect(sendMailMock).toHaveBeenCalledTimes(1);
    expect(db.user[0].email).toBe('alice@example.com');
  });
});

function addOAuthAccount(providerId: string, accountId = `${providerId}-1`, userId = 'user-1') {
  db.account.push({ id: `${userId}-${accountId}`, providerId, accountId, userId, createdAt: new Date(), updatedAt: new Date() });
}

function unlink(accountId: string, sessionCookie = cookie) {
  return auth.handler(new Request(`${BASE_URL}/api/auth/unlink-account`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', origin: BASE_URL, cookie: sessionCookie, 'x-forwarded-for': `192.0.2.${testIP}` },
    body: JSON.stringify({ accountId }),
  }));
}

describe('Unlinking accounts', () => {
  it('removes every external account while preserving email sign-in', async () => {
    addOAuthAccount('google');
    addOAuthAccount('github');
    expect((await unlink('user-1-google-1')).status).toBe(200);
    expect((await unlink('user-1-github-1')).status).toBe(200);
    expect(db.account).toHaveLength(1);
    expect(db.account[0].providerId).toBe('credential');
    expect(db.account[0].password).toBeTruthy();
    expect(db.user[0].email).toBe('alice@example.com');
  });

  it('rejects direct requests to unlink the credential account by its local ID', async () => {
    addOAuthAccount('google');
    expect((await unlink('account-1')).status).toBe(400);
    expect(db.account).toHaveLength(2);
    expect(db.account[0].providerId).toBe('credential');
  });

  it('rejects provider-side identifiers and removes only the selected local account', async () => {
    addOAuthAccount('google', 'first-google');
    addOAuthAccount('google', 'second-google');
    expect((await unlink('first-google')).status).toBe(400);
    expect(db.account).toHaveLength(3);
    expect((await unlink('user-1-first-google')).status).toBe(200);
    expect(db.account.map(account => account.accountId)).toEqual(['user-1', 'second-google']);
  });

  it('requires a usable email password before unlinking OAuth accounts', async () => {
    db.account[0].password = null;
    addOAuthAccount('google');
    const response = await unlink('user-1-google-1');
    expect(response.status).toBe(400);
    expect((await response.json()).message).toBe('Set an email password before removing linked accounts.');
    expect(db.account).toHaveLength(2);
  });

  it('never removes another user’s linked account', async () => {
    addOAuthAccount('google', 'other-google', 'user-2');
    expect((await unlink('user-2-other-google')).status).toBe(400);
    expect(db.account).toHaveLength(2);
  });

  it('lets OAuth-only users establish email sign-in through password reset, then unlink OAuth', async () => {
    db.account.length = 0;
    addOAuthAccount('google');
    expect((await unlink('user-1-google-1')).status).toBe(400);
    await auth.api.requestPasswordReset({ body: { email: 'alice@example.com', redirectTo: '/reset-password' } });
    expect(sendMailMock).toHaveBeenCalledWith('alice@example.com', 'Reset Your Password', expect.any(String));
    const verification = db.verification.find(row => String(row.identifier).startsWith('reset-password:'));
    expect(verification).toBeDefined();
    const token = String(verification?.identifier).slice('reset-password:'.length);
    await auth.api.resetPassword({ body: { token, newPassword: 'New-test-password-123!' } });
    const login = await auth.api.signInEmail({
      body: { email: 'alice@example.com', password: 'New-test-password-123!' }, asResponse: true,
    });
    expect(login.status).toBe(200);
    cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    expect((await unlink('user-1-google-1')).status).toBe(200);
    expect(db.account).toHaveLength(1);
    expect(db.account[0].providerId).toBe('credential');
  });

  it('rejects unauthenticated and stale sessions', async () => {
    addOAuthAccount('google');
    expect((await unlink('user-1-google-1', '')).status).toBe(401);
    db.session[0].createdAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    expect((await unlink('user-1-google-1')).status).toBe(403);
    expect(db.account).toHaveLength(2);
  });
});

describe('Turnstile authentication boundary', () => {
  it('blocks direct login and registration requests, including server API calls', async () => {
    vi.stubEnv('TURNSTILE_ENABLED', 'true');
    vi.stubEnv('TURNSTILE_SITE_KEY', 'test-site');
    vi.stubEnv('TURNSTILE_SECRET_KEY', 'test-secret');
    vi.stubEnv('TURNSTILE_HOSTNAMES', 'example.com');
    try {
      for (const [path, body] of [
        ['/sign-in/email', { email: 'alice@example.com', password: 'Test-password-123!' }],
        ['/sign-up/email', { name: 'New user', email: 'new@example.com', password: 'Test-password-123!' }],
        ['/sign-in/social', { provider: 'google' }],
      ] as const) {
        const response = await auth.handler(new Request(`${BASE_URL}/api/auth${path}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', origin: BASE_URL }, body: JSON.stringify(body),
        }));
        expect(response.status).toBe(403);
      }
      await expect(auth.api.signUpEmail({
        body: { name: 'New user', email: 'new@example.com', password: 'Test-password-123!' }, asResponse: true,
      })).rejects.toMatchObject({ statusCode: 403 });
      expect(db.user).toHaveLength(1);
    } finally {
      vi.stubEnv('TURNSTILE_ENABLED', 'false');
    }
  });
});
