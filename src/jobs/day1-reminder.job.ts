import cron from 'node-cron';
import type { FastifyBaseLogger } from 'fastify';
import { env } from '../config/env.js';
import { runDay1RemindersOnce } from '../services/reminder.service.js';

// Hourly at :15 (the trial-ending job runs at :00).
const SCHEDULE = '15 * * * *';

export const registerDay1ReminderJob = (log: FastifyBaseLogger): (() => void) | undefined => {
    if (env.NODE_ENV === 'test') {
        return undefined;
    }
    const task = cron.schedule(
        SCHEDULE,
        () => {
            void runDay1RemindersOnce(log);
        },
        { timezone: 'UTC' },
    );
    log.info({ schedule: SCHEDULE }, 'day-1 reminder job scheduled');
    return () => {
        void task.stop();
    };
};
