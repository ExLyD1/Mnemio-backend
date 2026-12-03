import type { FastifyRequest, FastifyReply } from 'fastify';
import * as authService from '../services/auth.service.js';
import * as googleOAuth from '../services/oauth.google.js';
import * as oauthExchange from '../services/oauth.exchange.js';
import { env } from '../config/env.js';
import {
    registerSchema,
    loginSchema,
    verifyEmailSchema,
    emailCodeSchema,
    resendOtpSchema,
} from '../schemas/auth.schema.js';
import { AppError, BadRequestError } from '../shared/errors.js';
import { resolveReturnOrigin } from '../shared/webOrigins.js';
import {
    setRefreshCookie,
    clearRefreshCookie,
    readRefreshCookie,
    setOAuthCookies,
    readOAuthCookies,
    clearOAuthCookies,
} from '../plugins/cookies.js';

const ctxOf = (request: FastifyRequest) => ({
    ip: request.ip || null,
    userAgent: request.headers['user-agent'] ?? null,
});

// Strip refreshToken from the JSON body — it lives in the cookie now.
const sendAuthResult = (reply: FastifyReply, result: authService.AuthResult, status = 200) => {
    setRefreshCookie(reply, result.refreshToken);
    const { refreshToken: _ignored, ...body } = result;
    void _ignored;
    reply.code(status).send(body);
};

export const register = async (request: FastifyRequest, reply: FastifyReply) => {
    const input = registerSchema.parse(request.body);
    const result = await authService.register(input, ctxOf(request));
    reply.code(201).send(result);
};

export const verifyEmail = async (request: FastifyRequest, reply: FastifyReply) => {
    const input = verifyEmailSchema.parse(request.body);
    const result = await authService.verifyEmail(request.server, input, ctxOf(request));
    sendAuthResult(reply, result);
};

export const emailCode = async (request: FastifyRequest, reply: FastifyReply) => {
    const input = emailCodeSchema.parse(request.body);
    reply.send(await authService.requestEmailCode(input, ctxOf(request)));
};

export const resendOtp = async (request: FastifyRequest, reply: FastifyReply) => {
    const input = resendOtpSchema.parse(request.body);
    const result = await authService.resendOtp(input, ctxOf(request));
    reply.send(result);
};

export const login = async (request: FastifyRequest, reply: FastifyReply) => {
    const input = loginSchema.parse(request.body);
    const result = await authService.login(request.server, input, ctxOf(request));
    sendAuthResult(reply, result);
};

export const refresh = async (request: FastifyRequest, reply: FastifyReply) => {
    const token = readRefreshCookie(request);
    try {
        const result = await authService.refresh(request.server, token, ctxOf(request));
        sendAuthResult(reply, result);
    } catch (err) {
        // A refresh token the server has rejected is dead for good. Clear it so
        // the browser stops presenting it on every app boot (which otherwise
        // re-ran reuse detection against an already-revoked family).
        clearRefreshCookie(reply);
        throw err;
    }
};

export const logout = async (request: FastifyRequest, reply: FastifyReply) => {
    const token = readRefreshCookie(request);
    await authService.logout(token);
    clearRefreshCookie(reply);
    reply.code(204).send();
};

export const me = async (request: FastifyRequest, reply: FastifyReply) => {
    const result = await authService.me(request.currentUser.sub);
    reply.send(result);
};

// ---------- Google OAuth ----------

type GoogleStartQuery = { returnOrigin?: string };

export const googleAuthStart = async (
    request: FastifyRequest<{ Querystring: GoogleStartQuery }>,
    reply: FastifyReply,
) => {
    // Which frontend to send the browser back to once this round-trip
    // completes — dev.mnemio.xyz, mnemio.xyz, localhost, whichever one the FE
    // that initiated this actually is, as long as it's on the WEB_URLS
    // allowlist. null (missing/invalid/not-allowlisted) just means "behave
    // like before": everything downstream falls back to env.WEB_URL.
    const returnOrigin = resolveReturnOrigin(request.query.returnOrigin);

    // Mirror the callback's redirect-on-failure pattern. The FE renders the
    // same /auth/oauth/error page either way; a 302 keeps the user inside
    // the browser flow instead of dumping a raw JSON error mid-redirect.
    try {
        googleOAuth.assertGoogleConfigured();
    } catch (err) {
        const reason = err instanceof AppError ? err.code : 'OAUTH_NOT_CONFIGURED';
        const target = new URL('/auth/oauth/error', returnOrigin ?? env.WEB_URL);
        target.searchParams.set('reason', reason);
        return reply.redirect(target.toString(), 302);
    }
    const { state, codeVerifier } = googleOAuth.newStateAndVerifier();
    setOAuthCookies(reply, state, codeVerifier, returnOrigin);
    const url = googleOAuth.buildAuthorizationUrl(state, codeVerifier);
    reply.redirect(url.toString(), 302);
};

type GoogleCallbackQuery = { code?: string; state?: string; error?: string };

export const googleAuthCallback = async (
    request: FastifyRequest<{ Querystring: GoogleCallbackQuery }>,
    reply: FastifyReply,
) => {
    const cookies = readOAuthCookies(request);
    // Re-validate against the current allowlist rather than trusting the
    // cookie value outright — cheap, and means a WEB_URLS change takes effect
    // immediately instead of only for OAuth attempts started after it.
    const returnOrigin = resolveReturnOrigin(cookies?.returnOrigin) ?? env.WEB_URL;

    const fail = (msg: string) => {
        const target = new URL('/auth/oauth/error', returnOrigin);
        target.searchParams.set('reason', msg);
        clearOAuthCookies(reply);
        return reply.redirect(target.toString(), 302);
    };

    if (request.query.error) {
        return fail(request.query.error);
    }
    if (!cookies) {
        return fail('missing_state');
    }
    if (!request.query.state || request.query.state !== cookies.state) {
        return fail('bad_state');
    }
    if (!request.query.code) {
        return fail('missing_code');
    }

    let profile: googleOAuth.GoogleProfile;
    try {
        profile = await googleOAuth.exchangeCodeAndFetchProfile(
            request.query.code,
            cookies.codeVerifier,
        );
    } catch (err) {
        request.log.warn({ err }, 'oauth google exchange failed');
        return fail('exchange_failed');
    }

    const result = await authService.signInWithProvider(
        request.server,
        {
            provider: 'google',
            providerUserId: profile.sub,
            email: profile.email,
            fullName: profile.name ?? null,
            emailVerifiedByProvider: profile.emailVerified,
        },
        { ip: request.ip || null, userAgent: request.headers['user-agent'] ?? null },
    );
    // NOTE: the refresh cookie is deliberately NOT set here. This callback runs
    // on the BACKEND origin (the FE sends the user to `oauthBase`), while every
    // later /auth/refresh goes to the FE origin through the Nuxt /api proxy. A
    // cookie set here would be invisible there, so the session died at the
    // 15-minute access-token expiry. It is set in oauthExchangeCode instead,
    // which the FE calls same-origin.
    clearOAuthCookies(reply);

    const exchangeCode = oauthExchange.stash(result);
    const target = new URL('/auth/oauth/callback', returnOrigin);
    target.searchParams.set('code', exchangeCode);
    reply.redirect(target.toString(), 302);
};

type ExchangeBody = { code?: unknown };

export const oauthExchangeCode = async (request: FastifyRequest, reply: FastifyReply) => {
    const code = (request.body as ExchangeBody | null | undefined)?.code;
    if (typeof code !== 'string' || code.length === 0) {
        throw new BadRequestError('OAUTH_BAD_EXCHANGE_CODE', 'Missing or invalid exchange code');
    }
    const result = oauthExchange.consume(code);
    if (!result) {
        throw new BadRequestError(
            'OAUTH_EXCHANGE_EXPIRED',
            'Exchange code expired or already used',
        );
    }
    // This request is same-origin (FE -> /api proxy -> here), so this is the
    // only place the refresh cookie can be set on the origin that will actually
    // send it back on later /auth/refresh calls.
    const { refreshToken, ...body } = result;
    setRefreshCookie(reply, refreshToken);
    reply.send(body);
};
