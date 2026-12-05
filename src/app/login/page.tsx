import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthCard } from "@/components/auth-card";
import { EmailSignIn } from "@/components/auth-forms";
import { SignedOutOnly } from "@/components/signed-out-only";
import { allowedDomains } from "@/lib/config";

export const metadata: Metadata = { title: "Welcome" };

/** The single entry point for students: email, then a code. Signed-in students are sent on. */
export default function WelcomePage({ searchParams }: PageProps<"/login">) {
  return (
    <AuthCard>
      <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-stone-100" aria-busy="true" />}>
        <SignedOutOnly searchParams={searchParams}>
          <EmailSignIn domain={allowedDomains()[0]} />
        </SignedOutOnly>
      </Suspense>
    </AuthCard>
  );
}
