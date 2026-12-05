"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { FormState } from "@/lib/form-state";
import { normalizePhone } from "@/lib/phone";

const profileSchema = z.object({
  name: z.string().trim().min(2, "Enter your name").max(60, "Keep your name under 60 characters"),
  phone: z
    .string()
    .trim()
    .refine((p) => p === "" || normalizePhone(p) !== null, "Enter a 10-digit mobile number, or + and a country code"),
  hostel: z.string().trim().max(40, "Keep this under 40 characters"),
});

export type ProfileState = (NonNullable<FormState> & { saved?: number }) | undefined;

/** Updates the signed-in student's own name and contact details; nobody else's. */
export async function updateProfile(_: ProfileState, formData: FormData): Promise<ProfileState> {
  const user = await requireUser("/account");
  const values = {
    name: String(formData.get("name") ?? ""),
    phone: String(formData.get("phone") ?? ""),
    hostel: String(formData.get("hostel") ?? ""),
  };
  const parsed = profileSchema.safeParse(values);
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors, values };

  await db.user.update({
    where: { id: user.id },
    data: {
      name: parsed.data.name,
      phone: normalizePhone(parsed.data.phone),
      hostel: parsed.data.hostel || null,
    },
  });
  refresh(); // the header shows the name
  return { values, saved: Date.now() };
}
