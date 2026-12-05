-- CreateEnum
CREATE TYPE "ContactMethod" AS ENUM ('PHONE', 'WHATSAPP', 'EMAIL', 'TELEGRAM', 'OTHER');

-- CreateEnum
CREATE TYPE "ContactVisibility" AS ENUM ('AFTER_ACCEPT', 'PUBLIC', 'CHAT_ONLY');

-- AlterTable
ALTER TABLE "Listing" ADD COLUMN     "contactEmail" TEXT,
ADD COLUMN     "contactOther" JSONB,
ADD COLUMN     "contactPhone" TEXT,
ADD COLUMN     "contactVisibility" "ContactVisibility" NOT NULL DEFAULT 'AFTER_ACCEPT',
ADD COLUMN     "preferredContact" "ContactMethod";
