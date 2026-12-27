-- Stay fees owed for the confirmed room, so approval and check-in see the full amount.
ALTER TABLE "Registration" ADD COLUMN "stayFeeCents" INTEGER NOT NULL DEFAULT 0;
