import { z } from 'zod';

export const unsubscribeQuerySchema = z.object({
    u: z.string().uuid(),
    t: z.string().min(1).max(100),
});
