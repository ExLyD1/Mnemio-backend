import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import * as authRepo from '../src/repositories/auth.repository.js';
import { verifyEmail } from '../src/services/auth.service.js';
import { hashOtp } from '../src/services/otp.service.js';

vi.mock('../src/repositories/auth.repository.js', async () => {
    const actual = await vi.importActual<typeof authRepo>('../src/repositories/auth.repository.js');
    return {
        ...actual,
        findUserById: vi.fn(),
        findActiveVerification: vi.fn(),
        consumeVerification: vi.fn(),
        incrementVerificationAttempts: vi.fn(),
        markEmailVerified: vi.fn(),
        createRefreshToken: vi.fn(),
        writeAuditLog: vi.fn(),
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
const verifiedUser = {
    id: 'user-1',
    email: 'a@b.c',
    username: 'author',
    fullName: null,
    birthday: null,
    avatarUrl: null,
    emailVerifiedAt: new Date('2026-09-01T00:00:00Z'),
    onboardedAt: new Date('2026-09-01T00:00:00Z'),
    role: 'user',
    xp: 0,
    streak: 0,
    createdAt: new Date('2026-09-01T00:00:00Z'),
    updatedAt: new Date('2026-09-01T00:00:00Z'),
} as never;

describe('verify-email never issues tokens without a valid code', () => {
    beforeEach(() => vi.clearAllMocks());

    it('rejects an already-verified user (e.g. a public deck author id) with no code issued', async () => {
        repo.findUserById.mockResolvedValue(verifiedUser);
        repo.findActiveVerification.mockResolvedValue(null);
        await expect(
            verifyEmail(fastify, { userId: 'user-1', code: '000000' }, ctx),
        ).rejects.toMatchObject({ code: 'AUTH_INVALID_CODE' });
        expect(repo.createRefreshToken).not.toHaveBeenCalled();
    });

    it('rejects an already-verified user with a wrong code', async () => {
        repo.findUserById.mockResolvedValue(verifiedUser);
        repo.findActiveVerification.mockResolvedValue({
            id: 'v1',
            attempts: 0,
            codeHash: hashOtp('123456'),
        } as never);
        await expect(
            verifyEmail(fastify, { userId: 'user-1', code: '000000' }, ctx),
        ).rejects.toMatchObject({ code: 'AUTH_INVALID_CODE' });
        expect(repo.createRefreshToken).not.toHaveBeenCalled();
    });

    it('signs a verified user in with the right code, without re-marking verified', async () => {
        repo.findUserById.mockResolvedValue(verifiedUser);
        repo.findActiveVerification.mockResolvedValue({
            id: 'v1',
            attempts: 0,
            codeHash: hashOtp('123456'),
        } as never);
        const result = await verifyEmail(fastify, { userId: 'user-1', code: '123456' }, ctx);
        expect(result.accessToken).toBe('access-token');
        expect(repo.consumeVerification).toHaveBeenCalledWith('v1');
        expect(repo.markEmailVerified).not.toHaveBeenCalled();
    });
});
