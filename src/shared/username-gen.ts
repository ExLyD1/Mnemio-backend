import { randomInt } from 'node:crypto';

// Reddit-style default handles ("visual_learner4821"); the user can change it in Profile.
// Every word is ≤ 9 letters, so `adj_noun0000` stays within the 24-char username limit.
const ADJECTIVES = [
    'visual',
    'curious',
    'quiet',
    'bright',
    'steady',
    'clever',
    'brave',
    'calm',
    'eager',
    'happy',
    'keen',
    'lucky',
    'merry',
    'nimble',
    'patient',
    'quick',
    'sharp',
    'sunny',
    'swift',
    'witty',
    'bold',
    'gentle',
    'cosmic',
    'golden',
];
const NOUNS = [
    'learner',
    'reader',
    'owl',
    'fox',
    'panda',
    'scholar',
    'thinker',
    'explorer',
    'student',
    'otter',
    'koala',
    'falcon',
    'writer',
    'linguist',
    'dreamer',
    'comet',
    'maple',
    'pixel',
];

const pick = (list: readonly string[]): string => list[randomInt(list.length)] ?? '';

export const randomUsername = (): string =>
    `${pick(ADJECTIVES)}_${pick(NOUNS)}${randomInt(1000, 10000)}`;
