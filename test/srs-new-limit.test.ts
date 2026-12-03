import { describe, it, expect } from 'vitest';
import { newCardLimit } from '../src/services/srs.service.js';
import { SRS_DEFAULTS } from '../src/services/srs-engine.js';

describe('newCardLimit', () => {
    it('uses the daily allowance when nothing was introduced today', () => {
        expect(newCardLimit(0, 0)).toBe(SRS_DEFAULTS.newPerDay);
    });

    it('"+20" still adds 20 after the allowance and one "+20" were used up', () => {
        // 58-card deck: 20 (daily) + 20 (first "+20") introduced today, 18 left.
        expect(newCardLimit(40, 20)).toBe(20);
    });

    it('never goes negative without an explicit extra', () => {
        expect(newCardLimit(40, 0)).toBe(0);
    });
});
