-- AlterTable
ALTER TABLE "users" ADD COLUMN "d1ReminderSentAt" TIMESTAMP(3),
ADD COLUMN "emailReminders" BOOLEAN NOT NULL DEFAULT true;
