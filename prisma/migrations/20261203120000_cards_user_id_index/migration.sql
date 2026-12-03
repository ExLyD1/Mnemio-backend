-- cards.userId: every SRS rating counts the user's cards (achievement stats),
-- which was a full table scan without this index.
CREATE INDEX "cards_userId_idx" ON "cards"("userId");
