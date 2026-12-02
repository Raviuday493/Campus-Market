import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthCard } from "@/components/auth-card";
import { SignupForm } from "@/components/auth-forms";
import { SignedOutOnly } from "@/components/signed-out-only";
import { allowedDomains } from "@/lib/config";

export const metadata: Metadata = { title: "Sign up" };

export default function SignupPage({ searchParams }: PageProps<"/signup">) {
  return (
    <AuthCard title="Create your account" subtitle="Only students with a campus email can join.">
      <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-stone-100" aria-busy="true" />}>
        <SignedOutOnly searchParams={searchParams}>
          <SignupForm domains={allowedDomains()} />
        </SignedOutOnly>
      </Suspense>
    </AuthCard>
  );
}
