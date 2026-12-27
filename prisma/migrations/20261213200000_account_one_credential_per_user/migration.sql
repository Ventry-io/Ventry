-- Better Auth only uses a credential account whose "accountId" equals the user id (sign-in, password reset,
-- setPassword). Rows created by our seeds, admin setup and /api/user had a random cuid instead, so those users could
-- not sign in with a password, and a password reset created a second credential row next to the old one.

-- 1. Duplicates: keep the row Better Auth actually uses (accountId = userId, i.e. the password that works today).
--    Among equals, keep the oldest.
DELETE FROM "account" a
USING "account" b
WHERE a."providerId" = 'credential'
  AND b."providerId" = 'credential'
  AND a."userId" = b."userId"
  AND a."id" <> b."id"
  AND (
    (b."accountId" = b."userId" AND a."accountId" <> a."userId")
    OR ((a."accountId" = a."userId") = (b."accountId" = b."userId") AND (a."createdAt", a."id") > (b."createdAt", b."id"))
  );

-- 2. Repair the remaining rows so Better Auth finds them.
UPDATE "account" SET "accountId" = "userId" WHERE "providerId" = 'credential' AND "accountId" <> "userId";

-- 3. At most one credential account per user. Partial unique index: Prisma's schema can't express it, so it lives
--    only here (see the note on model Account).
CREATE UNIQUE INDEX "account_one_credential_per_user" ON "account" ("userId") WHERE "providerId" = 'credential';
