-- users.onboardedAt: set once a user finished or skipped first-run.
-- Every existing account is backfilled as onboarded, so returning users (incl.
-- Google accounts that never got a username) never see first-run again; only
-- accounts created after this migration start with NULL.

-- AlterTable
ALTER TABLE "users" ADD COLUMN "onboardedAt" TIMESTAMP(3);

-- Backfill
UPDATE "users" SET "onboardedAt" = "createdAt" WHERE "onboardedAt" IS NULL;
