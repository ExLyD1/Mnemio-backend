import * as sessionsRepo from '../repositories/sessions.repository.js';
import * as decksRepo from '../repositories/decks.repository.js';
import * as activityRepo from '../repositories/activity.repository.js';
import * as achievementsService from './achievements.service.js';
import type { PublicAchievement } from './achievements.service.js';
import * as milestone from './milestone.service.js';
import * as analytics from './analytics.service.js';
import { trackStudied } from './user-decks.service.js';
import { BadRequestError, NotFoundError } from '../shared/errors.js';
import { toPublicSession, type PublicSession } from '../shared/mappers.session.js';
import { DEFAULT_TZ } from './tz.js';
import type {
    CompleteSessionInput,
    CreateSessionInput,
    UpdateSessionInput,
} from '../schemas/session.schema.js';

// XP formula (locked by frontend plan): correct * 10 + (completed ? 25 : 0).
// Server is authoritative — clients cannot supply xp. The +25 is withheld when
// another session of the same review run already took it (bonusEligible false).
export const computeXp = (correct: number, completed: boolean, bonusEligible = true): number =>
    correct * 10 + (completed && bonusEligible ? 25 : 0);

// Session duration persisted on completion (powers /stats/study-time). Prefer a
// duration the client already reported via PATCH /sessions/:id (it reflects real
// active study time, excluding pauses); otherwise fall back to wall-clock
// elapsed since the session started. Never negative.
export const resolveDurationMs = (
    reportedDurationMs: number,
    startedAt: Date,
    now: Date,
): number =>
    reportedDurationMs > 0 ? reportedDurationMs : Math.max(0, now.getTime() - startedAt.getTime());

export const start = async (ownerId: string, input: CreateSessionInput): Promise<PublicSession> => {
    // Owners study their own decks; anyone may study a public deck. The session
    // row itself belongs to the requester (userId = ownerId), so a viewer's
    // session never touches the owner's data. Private decks 404 for non-owners.
    const deck = await decksRepo.findDeckByIdUnscoped(input.deckId);
    if (!deck || (deck.authorId !== ownerId && !deck.isPublic)) {
        throw new NotFoundError('DECK_NOT_FOUND', 'Deck not found');
    }

    const cards = await sessionsRepo.listDeckCardIds(input.deckId);
    if (cards.length === 0) {
        throw new BadRequestError('DECK_EMPTY', 'Cannot start a session on an empty deck');
    }

    // A subset round (e.g. "study unknown", or a shuffled order) tells us which
    // cards it will actually show. Intersect with the deck's real cards so a
    // client can never widen a session beyond the deck it was authorised for,
    // and preserve the client's order — resume() rebuilds from this list.
    const deckCardIds = new Set(cards.map((c) => c.id));
    const requested = input.cardIds?.filter((id) => deckCardIds.has(id));
    if (input.cardIds && (!requested || requested.length === 0)) {
        throw new BadRequestError(
            'SESSION_NO_CARDS',
            'None of the requested cards are in this deck',
        );
    }
    const sessionCardIds = requested ?? cards.map((c) => c.id);

    const session = await sessionsRepo.startSession({
        userId: ownerId,
        deckId: input.deckId,
        mode: input.mode,
        cardIds: sessionCardIds,
        srsEnabled: input.srsEnabled,
        runId: input.runId ?? null,
    });
    return toPublicSession(session);
};

const toProgressPatch = (input: UpdateSessionInput | CompleteSessionInput) => {
    const patch: sessionsRepo.SessionProgressPatch = {};
    if ('cardIndex' in input && input.cardIndex !== undefined) {
        patch.cardIndex = input.cardIndex;
    }
    if (input.correct !== undefined) {
        patch.correct = input.correct;
    }
    if (input.counts !== undefined) {
        patch.countsAgain = input.counts.again;
        patch.countsHard = input.counts.hard;
        patch.countsGood = input.counts.good;
        patch.countsEasy = input.counts.easy;
    }
    if (input.revisitCardIds !== undefined) {
        patch.revisitCardIds = input.revisitCardIds;
    }
    if (input.durationMs !== undefined) {
        patch.durationMs = input.durationMs;
    }
    return patch;
};

export const updateProgress = async (
    ownerId: string,
    sessionId: string,
    input: UpdateSessionInput,
): Promise<PublicSession> => {
    const patch = toProgressPatch(input);
    const { count } = await sessionsRepo.updateProgress(sessionId, ownerId, patch);
    if (count === 0) {
        throw new NotFoundError('SESSION_NOT_FOUND', 'Active session not found');
    }
    const fresh = await sessionsRepo.findSessionOwned(sessionId, ownerId);
    if (!fresh) {
        throw new NotFoundError('SESSION_NOT_FOUND', 'Session not found');
    }
    // Progress through the round: the cards before `cardIndex` have been seen.
    // Covers every mode (flashcard / multiple choice, SRS on or off) and rounds
    // the user leaves unfinished. Side effect only (library).
    if (input.cardIndex !== undefined) {
        trackStudied(ownerId, fresh.deckId, fresh.cardIds.slice(0, fresh.cardIndex));
    }
    return toPublicSession(fresh);
};

export const complete = async (
    ownerId: string,
    sessionId: string,
    tz: string = DEFAULT_TZ,
    snapshot: CompleteSessionInput = {},
): Promise<PublicSession & { newAchievements: PublicAchievement[] }> => {
    const session = await sessionsRepo.findSessionOwned(sessionId, ownerId);
    if (!session) {
        throw new NotFoundError('SESSION_NOT_FOUND', 'Session not found');
    }
    if (session.status !== 'active') {
        throw new BadRequestError('SESSION_NOT_ACTIVE', 'Session is not active');
    }

    // A final snapshot (if any) wins over what was PATCHed, and lands in the same
    // write as the completion, so XP is computed from the snapshot's `correct`.
    const patch = toProgressPatch(snapshot);
    const correctAnswers = patch.correct ?? session.correct;
    // A review run writes one session per deck it touched; only the first of
    // them to complete earns the +25, so N decks never out-earn one session.
    // No race: only the single active session can complete, and a run's
    // sessions are started one after another.
    const bonusEligible =
        !session.runId ||
        !(await sessionsRepo.hasCompletedInRun(ownerId, session.runId, sessionId));
    const xp = computeXp(correctAnswers, true, bonusEligible);
    const cardsStudied = session.cardIds.length;
    const durationMs = resolveDurationMs(
        patch.durationMs ?? session.durationMs,
        session.startedAt,
        new Date(),
    );

    const { count } = await sessionsRepo.completeSession(sessionId, ownerId, {
        ...patch,
        xpAwarded: xp,
        cardsStudied,
        correctAnswers,
        cardIndex: cardsStudied,
        correct: correctAnswers,
        durationMs,
    });
    if (count === 0) {
        throw new BadRequestError('SESSION_NOT_ACTIVE', 'Session was no longer active');
    }
    await sessionsRepo.incrementUserXp(ownerId, xp);

    // A completed round studied every card it listed (library). Side effect
    // only — placed after XP is paid and never awaited.
    trackStudied(ownerId, session.deckId, session.cardIds);

    // Browse-mode sessions (SRS off) never call POST /srs/rate per-card, so
    // they never touch dailyActivity either — leaving streaks, the weekly
    // goal, and "cards reviewed" permanently at 0 no matter how much the user
    // actually studies. Roll the day's counters here instead, once per
    // session, for exactly the sessions that wouldn't otherwise report any
    // activity. SRS sessions already get this per-card via srs.service.rate(),
    // so skip them here to avoid double-counting.
    if (!session.srsEnabled && cardsStudied > 0) {
        await activityRepo
            .recordReview(ownerId, {
                wasCorrect: correctAnswers > 0,
                reviews: cardsStudied,
                correct: correctAnswers,
                durationMs,
                tz,
            })
            .catch((err) => {
                // eslint-disable-next-line no-console
                console.error('[activity] recordReview (browse session) failed', err);
            });
    }

    // Achievement errors must not break session completion — swallow to [].
    const newAchievements = await achievementsService
        .evaluate(ownerId, 'session_complete')
        .catch(() => []);

    void milestone.checkFirstSession(ownerId);
    // Once per session: completeSession's count guard above rejects a repeat.
    // "First session" is first_value_reached{first_session}, not a prop here.
    analytics.track(ownerId, 'study_session_completed', {
        study_mode: session.mode,
        deck_id: session.deckId,
        cards_count: cardsStudied,
        correct_count: correctAnswers,
        duration_sec: Math.round(durationMs / 1000),
        srs_enabled: session.srsEnabled,
        is_review_run: Boolean(session.runId),
    });

    const fresh = await sessionsRepo.findSessionOwned(sessionId, ownerId);
    if (!fresh) {
        throw new NotFoundError('SESSION_NOT_FOUND', 'Session not found');
    }
    return { ...toPublicSession(fresh), newAchievements };
};

export const latestIncomplete = async (ownerId: string): Promise<PublicSession | null> => {
    const session = await sessionsRepo.findLatestIncomplete(ownerId);
    return session ? toPublicSession(session) : null;
};

export const active = async (ownerId: string): Promise<PublicSession | null> => {
    const session = await sessionsRepo.findActiveSession(ownerId);
    return session ? toPublicSession(session) : null;
};

export const exit = async (ownerId: string, sessionId: string): Promise<PublicSession> => {
    const { count } = await sessionsRepo.exitSession(sessionId, ownerId);
    if (count === 0) {
        throw new NotFoundError('SESSION_NOT_FOUND', 'Active session not found');
    }
    const fresh = await sessionsRepo.findSessionOwned(sessionId, ownerId);
    if (!fresh) {
        throw new NotFoundError('SESSION_NOT_FOUND', 'Session not found');
    }
    return toPublicSession(fresh);
};

export const resume = async (ownerId: string, sessionId: string): Promise<PublicSession> => {
    const count = await sessionsRepo.resumeSession(sessionId, ownerId);
    if (count === 0) {
        throw new NotFoundError('SESSION_NOT_FOUND', 'Incomplete session not found');
    }
    const fresh = await sessionsRepo.findSessionOwned(sessionId, ownerId);
    if (!fresh) {
        throw new NotFoundError('SESSION_NOT_FOUND', 'Session not found');
    }
    return toPublicSession(fresh);
};
