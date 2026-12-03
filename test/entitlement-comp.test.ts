import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/env.js', () => ({ env: { COMP_PREMIUM_EMAILS: ['team@example.com'] } }));
vi.mock('../src/repositories/subscription.repository.js', () => ({ isEntitled: vi.fn() }));
vi.mock('../src/repositories/users.repository.js', () => ({ findUserById: vi.fn() }));

const subscriptionRepo = await import('../src/repositories/subscription.repository.js');
const usersRepo = await import('../src/repositories/users.repository.js');
const { getPlan } = await import('../src/services/entitlement.service.js');

const user = (email: string) => ({ id: 'u1', email }) as never;

describe('entitlement: complimentary premium', () => {
    beforeEach(() => {
        vi.mocked(subscriptionRepo.isEntitled).mockResolvedValue(false);
    });

    it('gives premium to an allowlisted email, case-insensitively', async () => {
        vi.mocked(usersRepo.findUserById).mockResolvedValue(user('Team@Example.com'));
        expect(await getPlan('u1')).toBe('premium');
    });

    it('keeps everyone else on free', async () => {
        vi.mocked(usersRepo.findUserById).mockResolvedValue(user('other@example.com'));
        expect(await getPlan('u1')).toBe('free');
    });

    it('a paid subscription wins without a user lookup', async () => {
        vi.mocked(subscriptionRepo.isEntitled).mockResolvedValue(true);
        vi.mocked(usersRepo.findUserById).mockClear();
        expect(await getPlan('u1')).toBe('premium');
        expect(usersRepo.findUserById).not.toHaveBeenCalled();
    });
});
