import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AuthCard } from "@/components/auth-card";
import { VerifyEmailForm } from "@/components/verify-email-form";
import { requireUser } from "@/lib/auth";
import { safeNextPath } from "@/lib/safe-next";
import { getVerificationStatus, maskEmail } from "@/lib/verification";

export const metadata: Metadata = { title: "Verify your email" };

export default function VerifyEmailPage({ searchParams }: PageProps<"/verify-email">) {
  return (
    <AuthCard title="Verify your email address">
      <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-stone-50" />}>
        <VerifyPanel searchParams={searchParams} />
      </Suspense>
    </AuthCard>
  );
}

async function VerifyPanel({
  searchParams,
}: {
  searchParams: PageProps<"/verify-email">["searchParams"];
}) {
  const sp = await searchParams;
  const next = safeNextPath(sp.next);
  const user = await requireUser(`/verify-email${next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`);
  if (user.emailVerified) redirect(next);

  const status = await getVerificationStatus(user.email);
  return (
    <VerifyEmailForm
      maskedEmail={maskEmail(user.email)}
      next={next}
      hasActiveCode={status.hasActiveCode}
      initialResendIn={status.resendIn}
      sendFailed={sp.sent === "failed"}
    />
  );
}
