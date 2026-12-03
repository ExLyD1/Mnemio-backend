import { describe, it, expect, vi } from 'vitest';

const { deleteMany } = vi.hoisted(() => ({ deleteMany: vi.fn() }));
vi.mock('../src/db/prisma.js', () => ({ prisma: { cardProgress: { deleteMany } } }));

import { resetDeck } from '../src/services/srs.service.js';
import { deckProgressParamsSchema } from '../src/schemas/srs.schema.js';

const DECK = '00000000-0000-4000-8000-00000000000a';

describe('srs / remove a deck from Practice', () => {
    it("deletes only the caller's progress rows for that deck", async () => {
        deleteMany.mockResolvedValue({ count: 18 });
        expect(await resetDeck('u1', DECK)).toEqual({ deleted: 18 });
        expect(deleteMany).toHaveBeenCalledWith({
            where: { userId: 'u1', card: { deckId: DECK } },
        });
    });

    it('rejects a deck id that is not a uuid', () => {
        expect(() => deckProgressParamsSchema.parse({ deckId: 'x' })).toThrow();
    });
});
