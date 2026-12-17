import { describe, expect, it } from 'vitest';
import { detectIntent } from '../src/services/chat.intent.js';

const base = { hasOpenDeck: false, hasImage: false, deckTitles: ['Німецькі вирази B2'] };

describe('detectIntent', () => {
    it('add verb + attached deck → add', () => {
        expect(detectIntent({ ...base, hasOpenDeck: true, message: 'Додай ці слова' })).toBe('add');
    });
    it('attached deck and no verb → add', () => {
        expect(detectIntent({ ...base, hasOpenDeck: true, message: 'ось ці слова: besorgt' })).toBe(
            'add',
        );
    });
    it('explicit create beats an attached deck', () => {
        expect(
            detectIntent({ ...base, hasOpenDeck: true, message: 'Створи колоду з 10 слів' }),
        ).toBe('create');
    });
    it('add verb naming a known deck, nothing attached → add', () => {
        expect(detectIntent({ ...base, message: 'add 5 words to німецькі вирази b2' })).toBe('add');
    });
    it('add verb with no deck known → auto (the model asks)', () => {
        expect(detectIntent({ ...base, message: 'додай слова' })).toBe('auto');
    });
    it('plain chat → auto', () => {
        expect(detectIntent({ ...base, message: 'how are you?' })).toBe('auto');
    });
    it('an image keeps the old behaviour', () => {
        expect(detectIntent({ ...base, hasOpenDeck: true, hasImage: true, message: 'add' })).toBe(
            'auto',
        );
    });
});
