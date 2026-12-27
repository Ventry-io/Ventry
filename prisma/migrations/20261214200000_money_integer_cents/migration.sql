-- Money moves from Float euros to integer cents (#179).
ALTER TABLE "Product" RENAME COLUMN "price" TO "priceCents";
ALTER TABLE "Product" ALTER COLUMN "priceCents" TYPE INTEGER USING ROUND("priceCents"::numeric * 100)::INTEGER;

ALTER TABLE "RegistrationItem" RENAME COLUMN "priceAtBooking" TO "priceAtBookingCents";
ALTER TABLE "RegistrationItem" ALTER COLUMN "priceAtBookingCents" TYPE INTEGER USING ROUND("priceAtBookingCents"::numeric * 100)::INTEGER;

ALTER TABLE "Payment" RENAME COLUMN "amount" TO "amountCents";
ALTER TABLE "Payment" ALTER COLUMN "amountCents" TYPE INTEGER USING ROUND("amountCents"::numeric * 100)::INTEGER;
