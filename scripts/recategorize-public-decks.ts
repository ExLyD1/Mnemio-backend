/**
 * Re-classify every PUBLIC deck's subject with AI, so Discover and onboarding
 * can find them ("IELTS Speaking" was filed under "other").
 *
 *   npx tsx scripts/recategorize-public-decks.ts              # dry run: prints, WRITES NOTHING
 *   npx tsx scripts/recategorize-public-decks.ts --apply      # write the changes
 *
 * A subject the deck's author picked themselves is kept, unless it is "other".
 * Needs DATABASE_URL, and ANTHROPIC_API_KEY + AI_PROVIDER=anthropic (otherwise
 * keyword rules are used). Prints the database host first: check it before --apply.
 */
import 'dotenv/config';
import { env } from '../src/config/env.js';
import { prisma } from '../src/db/prisma.js';
import { classify } from '../src/services/subjects.service.js';

const apply = process.argv.includes('--apply');

const main = async (): Promise<void> => {
    const host = (() => {
        try {
            return new URL(env.DATABASE_URL).host;
        } catch {
            return 'unknown';
        }
    })();
    console.log(
        `recategorize · ${apply ? 'APPLY' : 'DRY RUN'} · db ${host} · ai ${env.AI_PROVIDER}\n`,
    );

    const decks = await prisma.deck.findMany({
        where: {
            isPublic: true,
            OR: [{ subjectSource: { not: 'user' } }, { subject: 'other' }],
        },
        select: {
            id: true,
            title: true,
            description: true,
            sourceLanguage: true,
            targetLanguage: true,
            subject: true,
            cards: { select: { word: true }, orderBy: { position: 'asc' }, take: 10 },
        },
        orderBy: { createdAt: 'asc' },
    });

    let changed = 0;
    for (const deck of decks) {
        const result = await classify(
            {
                title: deck.title,
                description: deck.description,
                sourceLanguage: deck.sourceLanguage,
                targetLanguage: deck.targetLanguage,
                words: deck.cards.map((c) => c.word),
            },
            { origin: 'backfill' },
        );
        if (result.subject === deck.subject) {
            continue;
        }
        changed += 1;
        console.log(
            `${deck.subject.padEnd(11)} → ${result.subject.padEnd(11)} [${result.source}]  ${JSON.stringify(deck.title)}`,
        );
        if (apply) {
            await prisma.deck.update({
                where: { id: deck.id },
                data: { subject: result.subject, subjectSource: result.source },
            });
        }
    }
    console.log(
        `\n${decks.length} public decks checked, ${changed} ${apply ? 'changed' : 'would change'}.${
            apply ? '' : '\nNothing was written. Re-run with --apply to write.'
        }`,
    );
};

main()
    .catch((err: unknown) => {
        console.error(err instanceof Error ? err.message : err);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
