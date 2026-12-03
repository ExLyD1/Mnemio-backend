import type { FastifyRequest, FastifyReply } from 'fastify';
import { unsubscribeQuerySchema } from '../schemas/email.schema.js';
import * as reminderService from '../services/reminder.service.js';

const page = (title: string, body: string) => `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>
<body style="font-family:-apple-system,system-ui,Segoe UI,Roboto,sans-serif;max-width:480px;margin:64px auto;padding:0 16px;color:#1a1a1a">
<h1 style="font-size:20px">${title}</h1><p style="color:#555">${body}</p></body></html>`;

export const unsubscribe = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = unsubscribeQuerySchema.safeParse(request.query);
    const ok = parsed.success && (await reminderService.unsubscribe(parsed.data.u, parsed.data.t));
    reply
        .code(ok ? 200 : 400)
        .type('text/html; charset=utf-8')
        .send(
            ok
                ? page(
                      'Unsubscribed',
                      'You will no longer get reminder emails from Mnemio. / Ви більше не отримуватимете нагадувань від Mnemio.',
                  )
                : page(
                      'Link not valid',
                      'This unsubscribe link is broken or incomplete. / Посилання недійсне.',
                  ),
        );
};
