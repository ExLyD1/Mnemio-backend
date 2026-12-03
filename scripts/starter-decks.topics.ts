import type { Subject } from '../src/shared/subjects.js';

// What onboarding offers after "What are you learning?": one starter deck per
// subject and interface language. `uk` decks explain in Ukrainian, `en` in English.
export type StarterTopic = {
    subject: Exclude<Subject, 'other'>;
    locale: 'uk' | 'en';
    topic: string;
    sourceLanguage: string;
    targetLanguage: string;
};

const pair = (
    subject: StarterTopic['subject'],
    uk: [topic: string, target: string],
    en: [topic: string, target: string],
): StarterTopic[] => [
    { subject, locale: 'uk', topic: uk[0], sourceLanguage: 'uk', targetLanguage: uk[1] },
    { subject, locale: 'en', topic: en[0], sourceLanguage: 'en', targetLanguage: en[1] },
];

export const STARTER_TOPICS: StarterTopic[] = [
    ...pair(
        'languages',
        ['Everyday English phrases for real conversations (A2–B1)', 'en'],
        ['Spanish for beginners: the most useful everyday words', 'es'],
    ),
    ...pair(
        'test-prep',
        ['IELTS Academic vocabulary for Band 7+ (C1)', 'en'],
        ['IELTS Academic vocabulary for Band 7+ (C1)', 'en'],
    ),
    ...pair(
        'math',
        ['Алгебра: ключові терміни та поняття', 'uk'],
        ['Algebra: key terms and concepts', 'en'],
    ),
    ...pair(
        'science',
        ['Біологія клітини: основні терміни', 'uk'],
        ['Cell biology: key terms', 'en'],
    ),
    ...pair(
        'medicine',
        ['Анатомія людини: основні терміни', 'uk'],
        ['Human anatomy: essential terms', 'en'],
    ),
    ...pair(
        'technology',
        ['Програмування: базові терміни для початківців', 'uk'],
        ['Programming fundamentals: key terms', 'en'],
    ),
    ...pair('humanities', ['Філософія: ключові поняття', 'uk'], ['Philosophy: key concepts', 'en']),
    ...pair('social', ['Психологія: ключові поняття', 'uk'], ['Psychology: key concepts', 'en']),
    ...pair(
        'business',
        ['Бізнес і фінанси: базові терміни', 'uk'],
        ['Business and finance: essential terms', 'en'],
    ),
    ...pair('law', ['Право: базові юридичні терміни', 'uk'], ['Law: basic legal terms', 'en']),
    ...pair(
        'arts',
        ['Мистецтво: основні стилі та напрями', 'uk'],
        ['Art movements and styles', 'en'],
    ),
];
