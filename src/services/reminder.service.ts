import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import { env } from '../config/env.js';
import * as repo from '../repositories/reminder.repository.js';
import { sendMail } from './mail.service.js';
import { track } from './analytics.service.js';

const HOUR = 60 * 60 * 1000;
// Sent once, 20–28 h after signup: the hourly job sees each user in this window ~8 times.
const WINDOW_FROM_H = 28;
const WINDOW_TO_H = 20;

/** Unsubscribe token: an HMAC of the user id, so the link needs no login and can't be forged. */
export const unsubscribeToken = (userId: string): string =>
    createHmac('sha256', env.JWT_SECRET).update(`unsub:${userId}`).digest('base64url');

export const verifyUnsubscribe = (userId: string, token: string): boolean => {
    const expected = Buffer.from(unsubscribeToken(userId));
    const given = Buffer.from(token);
    return expected.length === given.length && timingSafeEqual(expected, given);
};

export const unsubscribeUrl = (userId: string): string =>
    `${env.APP_URL.replace(/\/$/, '')}/api/v1/email/unsubscribe?u=${encodeURIComponent(userId)}&t=${unsubscribeToken(userId)}`;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

type Locale = 'en' | 'uk';
const COPY = {
    en: {
        dueSubject: (n: number) => `Your ${n} cards are ready to review`,
        dueBody: (n: number) =>
            `Yesterday you started learning. ${n} cards are due now: a quick review today is what makes them stick.`,
        dueCta: 'Review now',
        newSubject: 'Finish your first deck in 1 minute',
        newBody:
            'You signed up yesterday. Learn your first 5 cards today: it takes about a minute.',
        newCta: 'Start learning',
        hi: (name: string) => (name ? `Hi ${name},` : 'Hi,'),
        unsub: 'Don’t want reminders? Unsubscribe',
    },
    uk: {
        dueSubject: (n: number) => `Ваші картки (${n}) готові до повторення`,
        dueBody: (n: number) =>
            `Учора ви почали вчитися. Зараз на повторення чекає карток: ${n}. Коротке повторення сьогодні допоможе їх запамʼятати.`,
        dueCta: 'Повторити',
        newSubject: 'Завершіть першу колоду за 1 хвилину',
        newBody:
            'Ви зареєструвалися вчора. Вивчіть сьогодні перші 5 карток: це займе близько хвилини.',
        newCta: 'Почати',
        hi: (name: string) => (name ? `Привіт, ${name}!` : 'Привіт!'),
        unsub: 'Не хочете нагадувань? Відписатися',
    },
} as const;

export const buildDay1Email = (opts: {
    userId: string;
    name: string | null;
    locale: Locale;
    due: number;
}) => {
    const c = COPY[opts.locale];
    const path = opts.due > 0 ? '/review' : '/decks';
    const link = `${env.APP_URL.replace(/\/$/, '')}${path}?utm_source=email&utm_medium=email&utm_campaign=d1_reminder`;
    const subject = opts.due > 0 ? c.dueSubject(opts.due) : c.newSubject;
    const body = opts.due > 0 ? c.dueBody(opts.due) : c.newBody;
    const cta = opts.due > 0 ? c.dueCta : c.newCta;
    const hi = c.hi(opts.name?.trim() ?? '');
    const unsub = unsubscribeUrl(opts.userId);
    const text = `${hi}\n\n${body}\n\n${cta}: ${link}\n\n${c.unsub}: ${unsub}\n`;
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>
<body style="font-family:-apple-system,system-ui,Segoe UI,Roboto,sans-serif;background:#f6f7f9;margin:0;padding:32px 16px;color:#1a1a1a">
  <table role="presentation" cellspacing="0" cellpadding="0" border="0" align="center" width="100%" style="max-width:480px;background:#ffffff;border-radius:12px;padding:32px">
    <tr><td>
      <p style="margin:0 0 12px 0;font-size:15px">${escapeHtml(hi)}</p>
      <p style="margin:0 0 24px 0;font-size:15px;line-height:1.5;color:#333">${escapeHtml(body)}</p>
      <a href="${link}" style="display:inline-block;background:#7c5cff;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:10px">${escapeHtml(cta)}</a>
      <p style="margin:28px 0 0 0;font-size:12px;color:#999"><a href="${unsub}" style="color:#999">${escapeHtml(c.unsub)}</a></p>
    </td></tr>
  </table>
</body></html>`;
    return {
        subject,
        text,
        html,
        // RFC 8058 one-click unsubscribe (Gmail / Yahoo bulk-sender rules).
        headers: {
            'List-Unsubscribe': `<${unsub}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
    };
};

export const runDay1RemindersOnce = async (log: FastifyBaseLogger, now = new Date()) => {
    let sent = 0;
    try {
        const users = await repo.day1Candidates(
            new Date(now.getTime() - WINDOW_FROM_H * HOUR),
            new Date(now.getTime() - WINDOW_TO_H * HOUR),
        );
        for (const user of users) {
            const claim = await repo.claimDay1(user.id, now);
            if (claim.count !== 1) {
                continue;
            }
            const due = await repo.countDue(user.id, now);
            const locale: Locale = user.preference?.nativeLanguage === 'uk' ? 'uk' : 'en';
            try {
                await sendMail({
                    to: user.email,
                    ...buildDay1Email({ userId: user.id, name: user.fullName, locale, due }),
                });
                sent += 1;
                track(user.id, 'reminder_email_sent', {
                    campaign: 'd1_reminder',
                    variant: due > 0 ? 'due' : 'new',
                    due_count: due,
                });
            } catch (err) {
                // Claimed but not sent: skipped rather than retried, so nobody gets it twice.
                log.warn({ err, userId: user.id }, 'day-1 reminder send failed');
            }
        }
    } catch (err) {
        log.warn({ err }, 'day-1 reminder job failed');
    }
    return sent;
};

export const unsubscribe = async (userId: string, token: string): Promise<boolean> => {
    if (!verifyUnsubscribe(userId, token)) {
        return false;
    }
    await repo.optOut(userId);
    return true;
};
