import { prisma } from '../db/prisma.js';

/** Verified users created inside [from, to] who haven't had the day-1 email or opted out. */
export const day1Candidates = (from: Date, to: Date) =>
    prisma.user.findMany({
        where: {
            createdAt: { gte: from, lte: to },
            emailVerifiedAt: { not: null },
            d1ReminderSentAt: null,
            emailReminders: true,
        },
        select: {
            id: true,
            email: true,
            fullName: true,
            preference: { select: { nativeLanguage: true } },
        },
        take: 500,
    });

// Atomic compare-and-set BEFORE sending, so two workers can't both send.
export const claimDay1 = (userId: string, now: Date) =>
    prisma.user.updateMany({
        where: { id: userId, d1ReminderSentAt: null, emailReminders: true },
        data: { d1ReminderSentAt: now },
    });

export const countDue = (userId: string, now: Date) =>
    prisma.cardProgress.count({ where: { userId, nextReviewAt: { lte: now } } });

export const optOut = (userId: string) =>
    prisma.user.updateMany({ where: { id: userId }, data: { emailReminders: false } });
