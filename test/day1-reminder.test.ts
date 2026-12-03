import { describe, it, expect, vi, beforeEach } from 'vitest';

const { prismaMock, sendMail, track } = vi.hoisted(() => ({
    prismaMock: {
        user: { findMany: vi.fn(), updateMany: vi.fn() },
        cardProgress: { count: vi.fn() },
    },
    sendMail: vi.fn(),
    track: vi.fn(),
}));
vi.mock('../src/db/prisma.js', () => ({ prisma: prismaMock }));
vi.mock('../src/services/mail.service.js', () => ({ sendMail }));
vi.mock('../src/services/analytics.service.js', () => ({ track }));

import {
    buildDay1Email,
    runDay1RemindersOnce,
    unsubscribe,
    unsubscribeToken,
} from '../src/services/reminder.service.js';

const log = { warn: vi.fn() } as never;
const NOW = new Date('2026-12-03T12:00:00.000Z');
const U1 = '00000000-0000-4000-8000-000000000001';
const user = (over = {}) => ({
    id: U1,
    email: 'learner@example.test',
    fullName: 'Ola',
    preference: { nativeLanguage: 'uk' },
    ...over,
});

describe('day-1 reminder', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        prismaMock.user.updateMany.mockResolvedValue({ count: 1 });
        prismaMock.cardProgress.count.mockResolvedValue(0);
        sendMail.mockResolvedValue(undefined);
    });

    it('picks verified, not-yet-reminded, not-opted-out users created 20–28 h ago', async () => {
        prismaMock.user.findMany.mockResolvedValue([]);
        await runDay1RemindersOnce(log, NOW);
        const { where } = prismaMock.user.findMany.mock.calls[0]![0];
        expect(where).toMatchObject({
            emailVerifiedAt: { not: null },
            d1ReminderSentAt: null,
            emailReminders: true,
        });
        expect(where.createdAt.gte.toISOString()).toBe('2026-12-02T08:00:00.000Z');
        expect(where.createdAt.lte.toISOString()).toBe('2026-12-02T16:00:00.000Z');
    });

    it('sends once, in Ukrainian, with the due-cards variant when cards are due', async () => {
        prismaMock.user.findMany.mockResolvedValue([user()]);
        prismaMock.cardProgress.count.mockResolvedValue(7);
        expect(await runDay1RemindersOnce(log, NOW)).toBe(1);
        const msg = sendMail.mock.calls[0]![0];
        expect(msg.to).toBe('learner@example.test');
        expect(msg.subject).toContain('7');
        expect(msg.text).toContain('/review?utm_source=email');
        expect(msg.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
        expect(track).toHaveBeenCalledWith(U1, 'reminder_email_sent', {
            campaign: 'd1_reminder',
            variant: 'due',
            due_count: 7,
        });
    });

    it('never sends twice: a user another worker already claimed is skipped', async () => {
        prismaMock.user.findMany.mockResolvedValue([user()]);
        prismaMock.user.updateMany.mockResolvedValue({ count: 0 });
        expect(await runDay1RemindersOnce(log, NOW)).toBe(0);
        expect(sendMail).not.toHaveBeenCalled();
        // The claim itself re-checks the opt-out, so a just-unsubscribed user is skipped too.
        expect(prismaMock.user.updateMany.mock.calls[0]![0].where).toMatchObject({
            d1ReminderSentAt: null,
            emailReminders: true,
        });
    });

    it('uses the "first deck" variant in English when nothing is due', () => {
        const mail = buildDay1Email({ userId: U1, name: null, locale: 'en', due: 0 });
        expect(mail.subject).toBe('Finish your first deck in 1 minute');
        expect(mail.text).toContain('/decks?utm_source=email');
    });

    it('escapes the name in the HTML body', () => {
        const mail = buildDay1Email({ userId: U1, name: '<b>x</b>', locale: 'en', due: 0 });
        expect(mail.html).not.toContain('<b>x</b>');
    });

    it('unsubscribes only with the matching token', async () => {
        prismaMock.user.updateMany.mockResolvedValue({ count: 1 });
        expect(await unsubscribe(U1, 'forged')).toBe(false);
        expect(prismaMock.user.updateMany).not.toHaveBeenCalled();
        expect(await unsubscribe(U1, unsubscribeToken(U1))).toBe(true);
        expect(prismaMock.user.updateMany).toHaveBeenCalledWith({
            where: { id: U1 },
            data: { emailReminders: false },
        });
    });
});
