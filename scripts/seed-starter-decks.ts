/**
 * Step 2 of 2: put the reviewed starter decks (scripts/fixtures/starter-decks.json)
 * into a database as public, featured decks owned by the "mnemio" account.
 *
 *   npx tsx scripts/seed-starter-decks.ts            # dry run: prints, WRITES NOTHING
 *   npx tsx scripts/seed-starter-decks.ts --apply    # write
 *
 * Safe to re-run: a deck the mnemio account already has (same title + language) is skipped.
 * The mnemio account's email is not routable (.local), so nobody can sign in as it.
 * Prints the database host first: check it before --apply.
 */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../src/config/env.js';
import { prisma } from '../src/db/prisma.js';
import type { StarterDeck } from './generate-starter-decks.js';

const FILE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'starter-decks.json');
const SYSTEM_EMAIL = 'starter-decks@mnemio.local';
const COVERS = ['#7C5CFF', '#2A9D8F', '#E76F51', '#F4A261', '#264653', '#E9C46A'];
const apply = process.argv.includes('--apply');

const main = async (): Promise<void> => {
    const host = (() => {
        try {
            return new URL(env.DATABASE_URL).host;
        } catch {
            return 'unknown';
        }
    })();
    console.log(`seed-starter-decks · ${apply ? 'APPLY' : 'DRY RUN'} · db ${host}\n`);
    const decks = JSON.parse(readFileSync(FILE, 'utf8')) as StarterDeck[];

    const owner =
        (await prisma.user.findUnique({ where: { email: SYSTEM_EMAIL } })) ??
        (apply
            ? await prisma.user.create({
                  data: {
                      email: SYSTEM_EMAIL,
                      username: 'mnemio',
                      fullName: 'Mnemio',
                      emailVerifiedAt: new Date(),
                      onboardedAt: new Date(),
                      emailReminders: false,
                  },
              })
            : null);
    const have = new Set(
        owner
            ? (
                  await prisma.deck.findMany({
                      where: { authorId: owner.id },
                      select: { title: true, sourceLanguage: true },
                  })
              ).map((d) => `${d.title}|${d.sourceLanguage}`)
            : [],
    );

    let created = 0;
    for (const [i, deck] of decks.entries()) {
        if (have.has(`${deck.title}|${deck.sourceLanguage}`)) {
            console.log(`skip   ${deck.subject}:${deck.locale}  ${deck.title} (exists)`);
            continue;
        }
        console.log(
            `create ${deck.subject}:${deck.locale}  ${deck.title} · ${deck.cards.length} cards`,
        );
        created += 1;
        if (!apply || !owner) {
            continue;
        }
        await prisma.deck.create({
            data: {
                authorId: owner.id,
                title: deck.title,
                description: deck.description,
                sourceLanguage: deck.sourceLanguage,
                targetLanguage: deck.targetLanguage,
                subject: deck.subject,
                subjectSource: 'user',
                isPublic: true,
                featured: true,
                // Stored count, normally kept up to date by the card service.
                cardCount: deck.cards.length,
                coverColor: COVERS[i % COVERS.length] ?? null,
                cards: {
                    create: deck.cards.map((c, position) => ({
                        userId: owner.id,
                        position,
                        word: c.word,
                        definition: c.definition,
                        phonetic: c.phonetic ?? null,
                        partOfSpeech: c.partOfSpeech ?? null,
                        example: c.example ?? null,
                        exampleTranslation: c.exampleTranslation ?? null,
                        tags: c.tags ?? [],
                        difficulty: c.difficulty ?? 'medium',
                    })),
                },
            },
        });
    }
    console.log(
        `\n${created} ${apply ? 'created' : 'would be created'}.${apply ? '' : '\nNothing was written. Re-run with --apply.'}`,
    );
};

main()
    .catch((err: unknown) => {
        console.error(err instanceof Error ? err.message : err);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
