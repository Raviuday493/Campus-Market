-- AlterTable
ALTER TABLE "Listing" ADD COLUMN     "managementTokenHash" TEXT,
ALTER COLUMN "sellerId" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "Listing_managementTokenHash_idx" ON "Listing"("managementTokenHash");
