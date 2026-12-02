import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthCard } from "@/components/auth-card";
import { LoginForm } from "@/components/auth-forms";
import { SignedOutOnly } from "@/components/signed-out-only";

export const metadata: Metadata = { title: "Log in" };

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <AuthCard title="Welcome back" subtitle="Log in with your campus email.">
      <Suspense fallback={<FormSkeleton />}>
        <SignedOutOnly searchParams={searchParams}>
          <LoginForm />
        </SignedOutOnly>
      </Suspense>
    </AuthCard>
  );
}

function FormSkeleton() {
  return <div className="h-64 animate-pulse rounded-xl bg-stone-100" aria-busy="true" />;
}
