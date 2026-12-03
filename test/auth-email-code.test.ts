import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as authRepo from '../src/repositories/auth.repository.js';
import type * as usersRepo from '../src/repositories/users.repository.js';
import { requestEmailCode } from '../src/services/auth.service.js';
import { randomUsername } from '../src/shared/username-gen.js';
import { usernameSchema } from '../src/schemas/users.schema.js';

vi.mock('../src/repositories/auth.repository.js', async () => {
    const actual = await vi.importActual<typeof authRepo>('../src/repositories/auth.repository.js');
    return {
        ...actual,
        findUserByEmail: vi.fn(),
        createUser: vi.fn(),
        findLatestVerification: vi.fn(),
        createEmailVerification: vi.fn(),
        writeAuditLog: vi.fn(),
    };
});
vi.mock('../src/repositories/users.repository.js', async () => {
    const actual = await vi.importActual<typeof usersRepo>(
        '../src/repositories/users.repository.js',
    );
    return { ...actual, findByUsername: vi.fn(async () => null) };
});
vi.mock('../src/services/mail.service.js', () => ({ sendOtpEmail: vi.fn() }));

const repo = vi.mocked(authRepo);
const ctx = { ip: '127.0.0.1', userAgent: 'vitest' };

describe('passwordless email code', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        repo.findLatestVerification.mockResolvedValue(null);
    });

    it('creates a passwordless account with a random username for a new email', async () => {
        repo.findUserByEmail.mockResolvedValue(null);
        repo.createUser.mockResolvedValue({ id: 'new-1', email: 'n@x.test' } as never);
        const result = await requestEmailCode({ email: 'n@x.test' }, ctx);
        expect(result.userId).toBe('new-1');
        const args = repo.createUser.mock.calls[0]![0];
        expect(args.passwordHash).toBeNull();
        expect(args.username).toMatch(/^[a-z]+_[a-z]+\d{4}$/);
        expect(repo.createEmailVerification).toHaveBeenCalledOnce();
    });

    it('sends a code to an existing account without creating another', async () => {
        repo.findUserByEmail.mockResolvedValue({ id: 'old-1', email: 'o@x.test' } as never);
        expect((await requestEmailCode({ email: 'o@x.test' }, ctx)).userId).toBe('old-1');
        expect(repo.createUser).not.toHaveBeenCalled();
    });

    it('enforces the resend cooldown', async () => {
        repo.findUserByEmail.mockResolvedValue({ id: 'old-1', email: 'o@x.test' } as never);
        repo.findLatestVerification.mockResolvedValue({ createdAt: new Date() } as never);
        await expect(requestEmailCode({ email: 'o@x.test' }, ctx)).rejects.toMatchObject({
            code: 'AUTH_OTP_COOLDOWN',
        });
    });

    it('always generates a valid username', () => {
        for (let i = 0; i < 500; i += 1) {
            expect(usernameSchema.safeParse(randomUsername()).success).toBe(true);
        }
    });
});
