"use client";

import { useActionState } from "react";
import { updateProfile } from "@/app/actions/profile";
import { FieldError, invalidProps } from "./field-error";
import { SubmitButton } from "./submit-button";

export function ProfileForm({ initial }: { initial: { name: string; phone: string; hostel: string } }) {
  const [state, action] = useActionState(updateProfile, undefined);
  const v = state?.values ?? initial;
  const e = state?.fieldErrors;
  return (
    <form action={action} key={state?.saved ?? 0} className="space-y-4">
      {state?.saved && (
        <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Saved.
        </p>
      )}
      <div>
        <label className="label" htmlFor="name">Your name</label>
        <input id="name" name="name" required autoComplete="name" defaultValue={v.name} className="input" {...invalidProps("name", e?.name)} />
        <FieldError id="name-error" errors={e?.name} />
        {!e?.name && <p className="mt-1 text-xs text-stone-500">Shown on your listings.</p>}
      </div>
      <div>
        <label className="label" htmlFor="phone">
          WhatsApp number <span className="font-normal text-stone-500">(optional)</span>
        </label>
        <input
          id="phone"
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="98765 43210"
          defaultValue={v.phone}
          className="input"
          {...invalidProps("phone", e?.phone)}
        />
        <FieldError id="phone-error" errors={e?.phone} />
      </div>
      <div>
        <label className="label" htmlFor="hostel">
          Hostel / Bhawan <span className="font-normal text-stone-500">(optional)</span>
        </label>
        <input id="hostel" name="hostel" defaultValue={v.hostel} className="input" {...invalidProps("hostel", e?.hostel)} />
        <FieldError id="hostel-error" errors={e?.hostel} />
      </div>
      <p className="text-xs text-stone-500">
        Verified students who open your listings can see your email, and your WhatsApp number if you add one.
      </p>
      <SubmitButton pendingText="Saving…">Save</SubmitButton>
    </form>
  );
}
