// Decides before the model runs whether a turn is "create a deck" or "add cards
// to an existing deck", so the model is only offered the matching tool.

export type ChatIntent = 'add' | 'create' | 'auto';

// \b is ASCII-only in JS, so word edges are spelled out with \p{L}.
const edge = (words: string): RegExp => new RegExp(`(?<![\\p{L}])(?:${words})(?![\\p{L}])`, 'iu');

const ADD_VERB = edge('add|append|додай|додайте|додати|додав|доповни|дописати|добав\\p{L}*');
const CREATE_VERB = edge(
    'create|make|build|generate|new deck|створи|створити|створіть|згенеруй|згенерувати|зроби|зробити|нову колоду|erstelle',
);

const key = (s: string): string =>
    s
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();

export const detectIntent = (p: {
    message: string;
    hasOpenDeck: boolean;
    hasImage: boolean;
    deckTitles: string[];
}): ChatIntent => {
    // An image goes through create_deck's extraction rules; keep today's behaviour.
    if (p.hasImage) {
        return 'auto';
    }
    const add = ADD_VERB.test(p.message);
    const create = CREATE_VERB.test(p.message);
    const msg = key(p.message);
    const namesDeck = p.deckTitles.some((t) => {
        const k = key(t);
        return k.length > 0 && msg.includes(k);
    });
    // An explicit "create" wins over an attached deck; "add" needs a deck to add to.
    if (create && !add) {
        return 'create';
    }
    if (add && (p.hasOpenDeck || namesDeck)) {
        return 'add';
    }
    if (create) {
        return 'create';
    }
    // A deck is attached and the message has no verb ("ось ці слова"): it is for that deck.
    if (p.hasOpenDeck && !add) {
        return 'add';
    }
    return 'auto';
};
