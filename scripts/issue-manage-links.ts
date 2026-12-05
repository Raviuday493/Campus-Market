// Gives private management links to listings that have none: the ones posted
// before accounts were removed. Run once, on the database you want to change:
//
//   npx tsx scripts/issue-manage-links.ts
//
// Each link is printed once and never again (only its hash is stored). Save
// them somewhere private. Listings that already have a link are left alone.
import "dotenv/config";
import { createHash, randomBytes } from "node:crypto";
import { PrismaClient } from "../src/generated/prisma/client";

const base = (process.env.PUBLIC_URL ?? "http://localhost:3000").replace(/\/$/, "");
const db = new PrismaClient();

async function main() {
  const listings = await db.listing.findMany({
    where: { managementTokenHash: null },
    select: { id: true, title: true },
    orderBy: { createdAt: "asc" },
  });
  if (listings.length === 0) {
    console.log("Every listing already has a management link. Nothing changed.");
    return;
  }
  for (const listing of listings) {
    const token = randomBytes(32).toString("base64url");
    const hash = createHash("sha256").update(token).digest("hex");
    await db.listing.update({ where: { id: listing.id }, data: { managementTokenHash: hash } });
    console.log(`${listing.title}\n  ${base}/manage/${listing.id}/${token}\n`);
  }
  console.log(`Issued ${listings.length} link(s). They are shown only once; save them now.`);
}

main()
  .catch((error) => {
    console.error("Failed. Nothing was changed for listings not yet updated.", error instanceof Error ? error.message : "");
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
