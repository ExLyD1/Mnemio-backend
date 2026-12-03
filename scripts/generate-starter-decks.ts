/**
 * Step 1 of 2: generate the onboarding starter decks with AI into a JSON file
 * you can read and edit before anything reaches a database.
 *
 *   npx tsx scripts/generate-starter-decks.ts                 # all missing topics
 *   npx tsx scripts/generate-starter-decks.ts --only math     # one subject (both languages)
 *   npx tsx scripts/generate-starter-decks.ts --force         # regenerate everything
 *
 * Writes scripts/fixtures/starter-decks.json. Needs ANTHROPIC_API_KEY +
 * AI_PROVIDER=anthropic. Touches no database. Step 2: seed-starter-decks.ts.
 */
import 'dotenv/config';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { draftDeck } from '../src/services/ai.service.js';
import { STARTER_TOPICS, type StarterTopic } from './starter-decks.topics.js';
import type { AiCardDraft } from '../src/services/ai.provider.js';

export type StarterDeck = Omit<StarterTopic, 'topic'> & {
    title: string;
    description: string;
    cards: AiCardDraft[];
};

const OUT = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'starter-decks.json');
const CARDS_PER_DECK = 20;
const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : undefined;
const force = args.includes('--force');
const keyOf = (d: { subject: string; locale: string }) => `${d.subject}:${d.locale}`;

const main = async (): Promise<void> => {
    const existing: StarterDeck[] = existsSync(OUT)
        ? (JSON.parse(readFileSync(OUT, 'utf8')) as StarterDeck[])
        : [];
    const byKey = new Map(existing.map((d) => [keyOf(d), d]));
    for (const topic of STARTER_TOPICS) {
        if ((only && topic.subject !== only) || (!force && byKey.has(keyOf(topic)))) {
            continue;
        }
        process.stdout.write(`${keyOf(topic).padEnd(16)} ${topic.topic} … `);
        // The user id is only read when sourceLanguage is missing; it is always set here.
        const draft = await draftDeck('starter-script', {
            topic: topic.topic,
            sourceLanguage: topic.sourceLanguage,
            targetLanguage: topic.targetLanguage,
            count: CARDS_PER_DECK,
        });
        const { topic: _topic, ...rest } = topic;
        void _topic;
        byKey.set(keyOf(topic), {
            ...rest,
            title: draft.title,
            description: draft.description,
            cards: draft.cards,
        });
        console.log(`${draft.cards.length} cards: ${draft.title}`);
        // Save after every deck, so a failure halfway keeps what was made.
        mkdirSync(dirname(OUT), { recursive: true });
        writeFileSync(OUT, `${JSON.stringify([...byKey.values()], null, 2)}\n`);
    }
    console.log(`\nWrote ${OUT}. Review it, then run scripts/seed-starter-decks.ts.`);
};

main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
});
