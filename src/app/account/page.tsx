import type { Metadata } from "next";
import { Suspense } from "react";
import { ProfileForm } from "@/components/profile-form";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";

export const metadata: Metadata = { title: "Your profile" };

export default function AccountPage() {
  return (
    <div className="mx-auto max-w-md">
      <h1 className="mb-5 text-2xl font-bold">Your profile</h1>
      <div className="rounded-2xl border border-stone-200 bg-white p-6">
        <Suspense fallback={<div className="h-72 animate-pulse rounded-xl bg-stone-50" />}>
          <Profile />
        </Suspense>
      </div>
    </div>
  );
}

async function Profile() {
  const user = await requireUser("/account");
  const row = await db.user.findUniqueOrThrow({
    where: { id: user.id },
    select: { name: true, email: true, phone: true, hostel: true },
  });
  return (
    <>
      <p className="mb-4 text-sm text-stone-500">
        Signed in as <span className="font-medium text-stone-900">{row.email}</span>
      </p>
      <ProfileForm initial={{ name: row.name, phone: row.phone ?? "", hostel: row.hostel ?? "" }} />
    </>
  );
}
