import { z } from 'zod';

const RESERVED_USERNAMES = new Set([
    'admin',
    'administrator',
    'root',
    'system',
    'support',
    'help',
    'mnemio',
    'api',
    'me',
    'user',
    'login',
    'register',
    'auth',
]);

export const usernameSchema = z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters')
    .max(24, 'Username must be at most 24 characters')
    .regex(/^[a-zA-Z0-9_]+$/, 'Username may only contain letters, numbers and underscores')
    .transform((s) => s.toLowerCase())
    .refine((s) => !RESERVED_USERNAMES.has(s), { message: 'This username is reserved' });

export const fullNameSchema = z.string().trim().min(1).max(64);

const MIN_AGE_YEARS = 13;
const today = () => new Date();
const yearsAgo = (n: number) => {
    const d = today();
    d.setUTCFullYear(d.getUTCFullYear() - n);
    return d;
};

export const birthdaySchema = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Birthday must be YYYY-MM-DD')
    .refine((s) => !Number.isNaN(Date.parse(s)), { message: 'Invalid birthday' })
    // Checked separately from the age-minimum refine below so a future date
    // (e.g. picked by mistake, or a client without the date-picker's min/max
    // constraints) gets its own clear message instead of the misleading
    // "must be at least 13 years old".
    .refine((s) => new Date(s) <= today(), { message: 'Birthday cannot be in the future' })
    .refine((s) => new Date(s) <= yearsAgo(MIN_AGE_YEARS), {
        message: `You must be at least ${MIN_AGE_YEARS} years old`,
    });

export const updateMeSchema = z
    .object({
        fullName: fullNameSchema.optional(),
        username: usernameSchema.optional(),
        birthday: birthdaySchema.optional(),
        // Only `null` is accepted: it removes the profile photo. Setting a new
        // photo goes through POST /media/uploads?kind=avatar.
        avatarUrl: z.null().optional(),
        // Only `true`: marks first-run done (finished or skipped). Can't be undone.
        onboarded: z.literal(true).optional(),
    })
    .refine(
        (v) =>
            v.fullName !== undefined ||
            v.username !== undefined ||
            v.birthday !== undefined ||
            v.avatarUrl !== undefined ||
            v.onboarded !== undefined,
        { message: 'At least one field is required' },
    );

export type UpdateMeInput = z.infer<typeof updateMeSchema>;
