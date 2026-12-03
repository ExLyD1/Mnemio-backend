import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { env } from './config/env.js';
import { prisma } from './db/prisma.js';
import { registerCleanupJob } from './jobs/cleanup.job.js';
import { registerTrialEndingJob } from './jobs/trial-ending.job.js';
import { registerDay1ReminderJob } from './jobs/day1-reminder.job.js';
import { registerErrorHandler } from './plugins/error-handler.js';
import { initSentry } from './plugins/sentry.js';
import { initAnalytics } from './services/analytics.service.js';
import { registerJwt } from './plugins/jwt.js';
import { registerCookies } from './plugins/cookies.js';
import authRoutes from './routes/auth.routes.js';
import usersRoutes from './routes/users.routes.js';
import decksRoutes from './routes/decks.routes.js';
import cardsRoutes from './routes/cards.routes.js';
import srsRoutes from './routes/srs.routes.js';
import sessionsRoutes from './routes/sessions.routes.js';
import dashboardRoutes from './routes/dashboard.routes.js';
import achievementsRoutes from './routes/achievements.routes.js';
import statsRoutes from './routes/stats.routes.js';
import discoverRoutes from './routes/discover.routes.js';
import libraryRoutes from './routes/library.routes.js';
import publicRoutes from './routes/public.routes.js';
import aiRoutes from './routes/ai.routes.js';
import importsRoutes from './routes/imports.routes.js';
import chatRoutes from './routes/chat.routes.js';
import mediaRoutes from './routes/media.routes.js';
import emailRoutes from './routes/email.routes.js';
import billingRoutes from './routes/billing.routes.js';

export const API_PREFIX = '/api/v1';

export const buildApp = async (): Promise<FastifyInstance> => {
    // Initialize Sentry before Fastify so any boot-time uncaught throws still
    // get captured. No-op when SENTRY_DSN is unset.
    initSentry();
    // Initialize server-side Mixpanel. No-op when MIXPANEL_TOKEN is unset.
    initAnalytics();

    const fastify = Fastify({
        logger: {
            level: env.LOG_LEVEL,
            redact: [
                'req.headers.authorization',
                'req.body.password',
                'req.body.refreshToken',
                'req.body.code',
            ],
            ...(env.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty' } } : {}),
        },
        trustProxy: true,
    });

    const corsOrigins = env.WEB_URLS.length > 0 ? env.WEB_URLS : [env.WEB_URL];

    await fastify.register(cors, {
        origin: (origin, callback) => {
            // Requests without Origin (curl, server-to-server, health checks)
            // are not CORS browser requests and can be accepted.
            if (!origin) {
                callback(null, true);
                return;
            }

            callback(null, corsOrigins.includes(origin));
        },
        credentials: true,
        methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'X-Timezone'],
    });

    await fastify.register(rateLimit, {
        global: false,
        max: 120,
        timeWindow: '1 minute',
        // Match our standard { code, message, details } envelope so the FE
        // doesn't need to special-case 429s from @fastify/rate-limit.
        // statusCode matters: @fastify/rate-limit throws this object, and the
        // error handler reads statusCode to decide the response. Without it the
        // 429 fell through to the catch-all and reached the client as a 500.
        errorResponseBuilder: (_req, context) => ({
            statusCode: 429,
            code: 'RATE_LIMITED',
            message: `Rate limit exceeded, retry in ${context.after}.`,
            details: { retryAfter: context.after, max: context.max },
        }),
    });

    await fastify.register(multipart, {
        // Hard ceiling for any upload; per-kind enforcement is in media.service.ts.
        limits: {
            fileSize: Math.max(
                env.MEDIA_MAX_AVATAR_BYTES,
                env.MEDIA_MAX_IMAGE_BYTES,
                env.MEDIA_MAX_AUDIO_BYTES,
                env.AI_IMAGE_MAX_BYTES,
            ),
        },
    });

    // Serve uploaded files from MEDIA_DIR under MEDIA_PUBLIC_BASE. Production
    // moves this to S3 via presigned URLs (see media.service.ts comment); gate
    // this on env.MEDIA_STORAGE once a second storage option exists.
    await fastify.register(fastifyStatic, {
        root: path.resolve(env.MEDIA_DIR),
        prefix: `${env.MEDIA_PUBLIC_BASE}/`,
        decorateReply: false,
    });

    await registerCookies(fastify);
    await registerJwt(fastify);
    registerErrorHandler(fastify);

    // Liveness — cheap, no I/O. Uptime monitors target this.
    fastify.get('/health', async () => ({ status: 'ok' }));

    // Readiness — touches the DB. Container orchestrators (Railway, k8s)
    // target this; a 503 here means "don't route traffic yet."
    fastify.get('/ready', async (_req, reply) => {
        try {
            await prisma.$queryRaw`SELECT 1`;
            return { status: 'ready' };
        } catch (err) {
            fastify.log.warn({ err }, 'readiness probe failed');
            return reply.code(503).send({
                code: 'NOT_READY',
                message: 'Database is not reachable.',
            });
        }
    });

    await fastify.register(
        async (api) => {
            await api.register(authRoutes);
            await api.register(usersRoutes);
            await api.register(decksRoutes);
            await api.register(cardsRoutes);
            await api.register(srsRoutes);
            await api.register(sessionsRoutes);
            await api.register(dashboardRoutes);
            await api.register(achievementsRoutes);
            await api.register(statsRoutes);
            await api.register(discoverRoutes);
            await api.register(libraryRoutes);
            await api.register(publicRoutes);
            await api.register(aiRoutes);
            await api.register(importsRoutes);
            await api.register(chatRoutes);
            await api.register(mediaRoutes);
            await api.register(billingRoutes);
            await api.register(emailRoutes);
        },
        { prefix: API_PREFIX },
    );

    const stopCleanup = registerCleanupJob(fastify.log);
    const stopTrialEnding = registerTrialEndingJob(fastify.log);
    const stopDay1Reminder = registerDay1ReminderJob(fastify.log);
    if (stopDay1Reminder) {
        fastify.addHook('onClose', async () => {
            stopDay1Reminder();
        });
    }
    if (stopTrialEnding) {
        fastify.addHook('onClose', async () => {
            stopTrialEnding();
        });
    }
    if (stopCleanup) {
        fastify.addHook('onClose', async () => {
            stopCleanup();
        });
    }

    return fastify;
};
