-- Sign-in now uses one-time email codes, so new accounts have no password.
-- Existing password hashes are kept untouched.
ALTER TABLE "User" ALTER COLUMN "passwordHash" DROP NOT NULL;
