import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import * as authRepo from '../src/repositories/auth.repository.js';
import * as usersRepo from '../src/repositories/users.repository.js';
import * as analytics from '../src/services/analytics.service.js';
import { signInWithProvider } from '../src/services/auth.service.js';
import { updateMe } from '../src/services/users.service.js';

vi.mock('../src/repositories/auth.repository.js', async () => {
    const actual = await vi.importActual<typeof authRepo>('../src/repositories/auth.repository.js');
    return {
        ...actual,
        findOAuthIdentity: vi.fn(),
        findUserById: vi.fn(),
        findUserByEmail: vi.fn(),
        createOAuthUser: vi.fn(),
        createOAuthIdentity: vi.fn(),
        createRefreshToken: vi.fn(),
        writeAuditLog: vi.fn(),
    };
});
vi.mock('../src/repositories/users.repository.js', async () => {
    const actual = await vi.importActual<typeof usersRepo>(
        '../src/repositories/users.repository.js',
    );
    return {
        ...actual,
        findUserById: vi.fn(),
        updateUser: vi.fn(),
        findByUsername: vi.fn(async () => null),
    };
});
vi.mock('../src/repositories/welcome.repository.js', () => ({
    getWelcomeState: vi.fn(async () => ({ hasDeck: false, hasSession: false, hasReviewed: false })),
}));
vi.mock('../src/services/entitlement.service.js', () => ({ getPlan: vi.fn(async () => 'free') }));
vi.mock('../src/services/analytics.service.js', () => ({ track: vi.fn(), setUserProps: vi.fn() }));

const fastify = { jwt: { sign: () => 'access-token' } } as unknown as FastifyInstance;
const ctx = { ip: '127.0.0.1', userAgent: 'vitest' };
const repo = vi.mocked(authRepo);
const users = vi.mocked(usersRepo);
const track = vi.mocked(analytics.track);

type U = Awaited<ReturnType<typeof authRepo.findUserById>>;
const makeUser = (over: Record<string, unknown> = {}) =>
    ({
        id: 'user-1',
        email: 'a@b.c',
        username: null,
        fullName: 'Tester',
        birthday: null,
        avatarUrl: null,
        emailVerifiedAt: new Date('2026-09-01T00:00:00Z'),
        onboardedAt: new Date('2026-09-01T00:00:00Z'),
        role: 'user',
        xp: 0,
        streak: 0,
        createdAt: new Date('2026-09-01T00:00:00Z'),
        updatedAt: new Date('2026-09-01T00:00:00Z'),
        ...over,
    }) as unknown as U;

const google = {
    provider: 'google' as const,
    providerUserId: 'g-1',
    email: 'a@b.c',
    fullName: 'Tester',
    emailVerifiedByProvider: true,
};
const eventNames = () => track.mock.calls.map((c) => c[1]);

describe('Google sign-in: new vs returning', () => {
    beforeEach(() => vi.clearAllMocks());

    it('returning user (username still null) is onboarded and logs in, not signs up', async () => {
        repo.findOAuthIdentity.mockResolvedValue({ userId: 'user-1' } as never);
        repo.findUserById.mockResolvedValue(makeUser());

        const result = await signInWithProvider(fastify, google, ctx);

        expect(result.user.onboarded).toBe(true);
        expect(eventNames()).toEqual(['login_completed']);
        expect(track).toHaveBeenCalledWith('user-1', 'login_completed', { method: 'google' });
    });

    it('existing email account linked by Google counts as a login', async () => {
        repo.findOAuthIdentity.mockResolvedValue(null);
        repo.findUserByEmail.mockResolvedValue(makeUser());

        await signInWithProvider(fastify, google, ctx);

        expect(eventNames()).toEqual(['login_completed']);
    });

    it('brand-new user is not onboarded and fires only account_created', async () => {
        repo.findOAuthIdentity.mockResolvedValue(null);
        repo.findUserByEmail.mockResolvedValue(null);
        repo.createOAuthUser.mockResolvedValue(makeUser({ onboardedAt: null }));

        const result = await signInWithProvider(fastify, google, ctx);

        expect(result.user.onboarded).toBe(false);
        expect(eventNames()).toEqual(['account_created']);
    });
});

describe('PATCH /users/me { onboarded: true }', () => {
    beforeEach(() => vi.clearAllMocks());

    it('stamps onboardedAt the first time', async () => {
        users.findUserById.mockResolvedValue(makeUser({ onboardedAt: null }));
        users.updateUser.mockResolvedValue(makeUser());

        await updateMe('user-1', { onboarded: true });

        const patch = users.updateUser.mock.calls[0]?.[1];
        expect(patch?.onboardedAt).toBeInstanceOf(Date);
    });

    it('keeps the original timestamp on a repeat call', async () => {
        users.findUserById.mockResolvedValue(makeUser());
        users.updateUser.mockResolvedValue(makeUser());

        const result = await updateMe('user-1', { onboarded: true });

        expect(users.updateUser.mock.calls[0]?.[1]).toEqual({});
        expect(result.user.onboarded).toBe(true);
    });
});
