import { getCurrentUser } from "@/lib/auth";
import { VerifyBannerContent } from "./verify-banner-content";

/** A reminder for signed-in students who haven't verified their email yet. */
export async function VerifyBanner() {
  const user = await getCurrentUser();
  if (!user || user.emailVerified) return null;
  return <VerifyBannerContent />;
}
