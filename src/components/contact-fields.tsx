"use client";

import { useRef, useState } from "react";
import {
  CONTACT_METHODS,
  MAX_OTHER_CONTACTS,
  OTHER_KINDS,
  VISIBILITY,
  type OtherContact,
  type OtherKind,
} from "@/lib/contact";
import { FieldError, invalidProps } from "./field-error";

export type ContactDefaults = {
  phone: string;
  email: string;
  preferred: string;
  visibility: string;
  others: OtherContact[];
};

export type OtherRow = { id: number; kind: OtherKind; handle: string };

/** The "other contact" rows. Kept in the parent form so they survive a failed submit. */
export function useOtherRows(initial: OtherContact[]) {
  const nextId = useRef(initial.length);
  const [rows, setRows] = useState<OtherRow[]>(() =>
    initial.map((o, id) => ({ id, kind: o.kind, handle: o.handle })),
  );
  return {
    rows,
    add: () => {
      if (rows.length >= MAX_OTHER_CONTACTS) return;
      setRows((r) => [...r, { id: nextId.current++, kind: "TELEGRAM", handle: "" }]);
    },
    update: (id: number, patch: Partial<Pick<OtherRow, "kind" | "handle">>) =>
      setRows((r) => r.map((row) => (row.id === id ? { ...row, ...patch } : row))),
    remove: (id: number) => setRows((r) => r.filter((row) => row.id !== id)),
  };
}

const PLACEHOLDER: Record<OtherKind, string> = {
  TELEGRAM: "username",
  INSTAGRAM: "username",
  OTHER: "e.g. Discord, or a hostel block",
};

export function ContactFields({
  defaults,
  errors,
  rows,
  addRow,
  updateRow,
  removeRow,
}: {
  defaults: ContactDefaults;
  errors?: Record<string, string[] | undefined>;
  rows: OtherRow[];
  addRow: () => void;
  updateRow: (id: number, patch: Partial<Pick<OtherRow, "kind" | "handle">>) => void;
  removeRow: (id: number) => void;
}) {
  const e = errors ?? {};
  return (
    <fieldset className="space-y-5 rounded-xl border border-stone-200 bg-stone-50/60 p-4 sm:p-5">
      <legend className="px-1 text-base font-semibold">Contact details</legend>
      <p className="-mt-2 text-sm text-stone-600">Let interested buyers know how they can reach you.</p>

      <div className="grid gap-5 sm:grid-cols-2 sm:gap-4">
        <div>
          <label className="label" htmlFor="phone">
            Phone number <span className="font-normal text-stone-500">(optional)</span>
          </label>
          <input
            id="phone"
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="98765 43210"
            defaultValue={defaults.phone}
            className="input"
            {...invalidProps("phone", e.phone)}
          />
          <FieldError id="phone-error" errors={e.phone} />
        </div>
        <div>
          <label className="label" htmlFor="email">
            Email <span className="font-normal text-stone-500">(optional)</span>
          </label>
          <input
            id="email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="name@example.com"
            defaultValue={defaults.email}
            className="input"
            {...invalidProps("email", e.email)}
          />
          <FieldError id="email-error" errors={e.email} />
        </div>
      </div>

      <div className="space-y-2">
        <span className="label block">
          Other ways to reach you <span className="font-normal text-stone-500">(optional, up to {MAX_OTHER_CONTACTS})</span>
        </span>
        {rows.map((row, i) => (
          <div key={row.id} className="grid gap-2 sm:grid-cols-[9.5rem_1fr_auto]">
            <select
              name="otherKind"
              aria-label={`Contact ${i + 1} type`}
              value={row.kind}
              onChange={(ev) => updateRow(row.id, { kind: ev.target.value as OtherKind })}
              className="input"
            >
              {Object.entries(OTHER_KINDS).map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>
            <input
              name="otherHandle"
              aria-label={`Contact ${i + 1} handle`}
              value={row.handle}
              onChange={(ev) => updateRow(row.id, { handle: ev.target.value })}
              placeholder={PLACEHOLDER[row.kind]}
              maxLength={60}
              className="input"
            />
            <button
              type="button"
              onClick={() => removeRow(row.id)}
              aria-label={`Remove contact ${i + 1}`}
              className="btn-secondary px-3"
            >
              ✕
            </button>
          </div>
        ))}
        {rows.length < MAX_OTHER_CONTACTS && (
          <button type="button" onClick={addRow} className="text-sm font-medium text-stone-700 underline hover:text-stone-950">
            + Add another contact method
          </button>
        )}
        <FieldError id="otherHandle-error" errors={e.otherHandle} />
      </div>

      <fieldset className="space-y-2" {...invalidProps("preferredContact", e.preferredContact)}>
        <legend className="label">Preferred way to be contacted</legend>
        <div className="flex flex-wrap gap-2">
          {Object.entries(CONTACT_METHODS).map(([k, label]) => (
            <label
              key={k}
              className="cursor-pointer rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm has-[:checked]:border-stone-900 has-[:checked]:bg-stone-900 has-[:checked]:text-white has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-stone-900"
            >
              <input
                type="radio"
                name="preferredContact"
                value={k}
                defaultChecked={defaults.preferred === k}
                className="sr-only"
              />
              {label}
            </label>
          ))}
        </div>
        <FieldError id="preferredContact-error" errors={e.preferredContact} />
      </fieldset>

      <fieldset className="space-y-2" {...invalidProps("contactVisibility", e.contactVisibility)}>
        <legend className="label">Who can see these details</legend>
        <div className="grid gap-2">
          {Object.entries(VISIBILITY).map(([k, option]) => (
            <label
              key={k}
              className="flex cursor-pointer gap-3 rounded-lg border border-stone-300 bg-white p-3 text-sm has-[:checked]:border-stone-900 has-[:checked]:ring-1 has-[:checked]:ring-stone-900"
            >
              <input
                type="radio"
                name="contactVisibility"
                value={k}
                defaultChecked={defaults.visibility === k}
                className="mt-0.5 h-4 w-4 accent-stone-900"
              />
              <span>
                <span className="block font-medium">{option.label}</span>
                <span className="block text-stone-500">{option.hint}</span>
              </span>
            </label>
          ))}
        </div>
        <FieldError id="contactVisibility-error" errors={e.contactVisibility} />
      </fieldset>

      <p className="rounded-lg bg-white px-3 py-2 text-xs text-stone-600">
        Your contact information is private by default. You control who can see it.
      </p>
    </fieldset>
  );
}
