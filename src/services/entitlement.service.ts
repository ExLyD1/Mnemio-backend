import * as subscriptionRepo from '../repositories/subscription.repository.js';
import * as usersRepo from '../repositories/users.repository.js';
import { env } from '../config/env.js';
import { PremiumRequiredError } from '../shared/errors.js';

// Complimentary Premium (team / testers) via the COMP_PREMIUM_EMAILS env list.
// No Paddle row is created, so billing pages still show the free state for them.
const isComp = async (userId: string): Promise<boolean> => {
    if (env.COMP_PREMIUM_EMAILS.length === 0) {
        return false;
    }
    const user = await usersRepo.findUserById(userId);
    return user !== null && env.COMP_PREMIUM_EMAILS.includes(user.email.toLowerCase());
};

const isPremium = async (userId: string): Promise<boolean> =>
    (await subscriptionRepo.isEntitled(userId)) || isComp(userId);

export const assertPremium = async (userId: string): Promise<void> => {
    if (!(await isPremium(userId))) {
        throw new PremiumRequiredError();
    }
};

export const getPlan = async (userId: string): Promise<'free' | 'premium'> =>
    (await isPremium(userId)) ? 'premium' : 'free';
