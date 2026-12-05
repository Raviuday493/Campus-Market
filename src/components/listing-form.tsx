"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import type { FormState } from "@/lib/form-state";
import { CATEGORIES, CONDITIONS } from "@/lib/listing-options";
import { ContactFields, type ContactDefaults, useOtherRows } from "./contact-fields";
import { FieldError, invalidProps } from "./field-error";
import { SubmitButton } from "./submit-button";

const MAX_IMAGES = 4;
const MAX_BYTES = 3 * 1024 * 1024;
const TYPES = ["image/jpeg", "image/png", "image/webp"];

type Initial = {
  title: string;
  description: string;
  price: string;
  category: string;
  condition: string;
  images: string[];
  /** Where to show each existing photo from. */
  imageUrls?: Record<string, string>;
};

// Phone photos are often 3-8 MB, and hosts like Vercel reject requests over
// 4.5 MB, so large photos are shrunk in the browser before upload.
const SHRINK_ABOVE = 900 * 1024;
const MAX_SIDE = 2000;
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;

/** Identity of the file the user picked, even after it has been shrunk. */
const pickedAs = new WeakMap<File, string>();
const rawKey = (f: File) => `${f.name}:${f.size}:${f.lastModified}`;
const fileKey = (f: File) => pickedAs.get(f) ?? rawKey(f);

/**
 * Re-encodes JPEGs (dropping EXIF data such as the GPS location phones add)
 * and shrinks any large photo to at most MAX_SIDE pixels. Falls back to the
 * original file if the browser can't do it.
 */
async function preparePhoto(file: File): Promise<File> {
  if (file.type !== "image/jpeg" && file.size <= SHRINK_ABOVE) return file;
  try {
    const bitmap = await createImageBitmap(file); // applies the EXIF rotation
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.fillStyle = "#fff"; // transparent PNG areas become white, not black
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
    if (!blob) return file;
    const out = new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", {
      type: "image/jpeg",
      lastModified: file.lastModified,
    });
    pickedAs.set(out, rawKey(file));
    return out;
  } catch {
    return file;
  }
}

/** Puts `files` into the file input, so what's previewed is exactly what's submitted. */
function syncInput(input: HTMLInputElement | null, files: File[]) {
  if (!input) return true;
  try {
    const dt = new DataTransfer();
    files.forEach((f) => dt.items.add(f));
    input.files = dt.files;
    return true;
  } catch {
    return false; // very old browsers can't set files programmatically
  }
}

export function ListingForm({
  action,
  initial,
  contact,
  submitLabel,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  initial?: Initial;
  /** Contact details to start from: the seller's own on a new listing, the saved ones when editing. */
  contact: ContactDefaults;
  submitLabel: string;
}) {
  const [state, formAction] = useActionState(action, undefined);
  const v = state?.values ?? initial;
  const e = state?.fieldErrors;
  const other = useOtherRows(contact.others);
  // After a failed submit, show what was typed rather than the saved values.
  const contactNow: ContactDefaults = state?.values
    ? {
        phone: state.values.phone ?? "",
        email: state.values.email ?? "",
        preferred: state.values.preferredContact ?? "",
        visibility: state.values.contactVisibility ?? contact.visibility,
        others: contact.others,
      }
    : contact;

  const [kept, setKept] = useState<string[]>(initial?.images ?? []);
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const previews = useMemo(() => files.map((f) => ({ key: fileKey(f), url: URL.createObjectURL(f) })), [files]);
  useEffect(() => () => previews.forEach((p) => URL.revokeObjectURL(p.url)), [previews]);

  // After a failed submit the form resets and the file input empties; put the
  // chosen photos back so they're still attached (and still match the previews).
  useEffect(() => {
    if (!syncInput(fileInput.current, files)) setFiles([]);
  }, [state, files]);

  const [preparing, setPreparing] = useState(false);

  async function addFiles(picked: File[]) {
    setFileError(null);
    const known = new Set(files.map(fileKey));
    const chosen = picked.filter((f) => !known.has(rawKey(f)));
    const wrongType = chosen.find((f) => !TYPES.includes(f.type));
    if (wrongType) return setFileError(`"${wrongType.name}" isn't a JPEG, PNG or WebP photo.`);
    if (kept.length + files.length + chosen.length > MAX_IMAGES) {
      return setFileError(`You can have up to ${MAX_IMAGES} photos in total.`);
    }
    setPreparing(true);
    const fresh = await Promise.all(chosen.map(preparePhoto));
    setPreparing(false);
    const big = fresh.find((f) => f.size > MAX_BYTES);
    if (big) return setFileError(`"${big.name}" is larger than 3 MB.`);
    const total = [...files, ...fresh].reduce((sum, f) => sum + f.size, 0);
    if (total > MAX_TOTAL_BYTES) {
      return setFileError("These photos are too large together (4 MB max). Try fewer or smaller photos.");
    }
    setFiles((current) => [...current, ...fresh]);
  }

  const total = kept.length + files.length;
  const hasErrors = Boolean(e && Object.values(e).some((x) => x?.length));

  return (
    // Remount fields after each submit so selects pick up the returned values.
    <form action={formAction} key={JSON.stringify(state?.values ?? null)} className="space-y-5">
      {(hasErrors || state?.error) && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {state?.error ?? "Please fix the highlighted fields below."}
        </p>
      )}

      <div>
        <label className="label" htmlFor="title">Title</label>
        <input
          id="title"
          name="title"
          required
          maxLength={80}
          placeholder="e.g. Hero Sprint 26T cycle, HC Verma Vol 1"
          defaultValue={v?.title}
          className="input"
          {...invalidProps("title", e?.title)}
        />
        <FieldError id="title-error" errors={e?.title} />
      </div>

      <div className="grid gap-5 sm:grid-cols-3 sm:gap-4">
        <div>
          <label className="label" htmlFor="price">Price (₹)</label>
          <input
            id="price"
            name="price"
            type="number"
            inputMode="numeric"
            min={0}
            step={1}
            required
            placeholder="0 if it's free"
            defaultValue={v?.price}
            className="input"
            {...invalidProps("price", e?.price)}
          />
          <FieldError id="price-error" errors={e?.price} />
        </div>
        <div>
          <label className="label" htmlFor="category">Category</label>
          <select
            id="category"
            name="category"
            required
            defaultValue={v?.category ?? ""}
            className="input"
            {...invalidProps("category", e?.category)}
          >
            <option value="" disabled>Choose…</option>
            {Object.entries(CATEGORIES).map(([k, label]) => (
              <option key={k} value={k}>{label}</option>
            ))}
          </select>
          <FieldError id="category-error" errors={e?.category} />
        </div>
        <div>
          <label className="label" htmlFor="condition">Condition</label>
          <select
            id="condition"
            name="condition"
            required
            defaultValue={v?.condition ?? ""}
            className="input"
            {...invalidProps("condition", e?.condition)}
          >
            <option value="" disabled>Choose…</option>
            {Object.entries(CONDITIONS).map(([k, label]) => (
              <option key={k} value={k}>{label}</option>
            ))}
          </select>
          <FieldError id="condition-error" errors={e?.condition} />
        </div>
      </div>

      <div>
        <label className="label" htmlFor="description">Description</label>
        <textarea
          id="description"
          name="description"
          required
          rows={5}
          maxLength={2000}
          placeholder="Condition details, age, what's included, where to pick it up…"
          defaultValue={v?.description}
          className="input"
          {...invalidProps("description", e?.description)}
        />
        <FieldError id="description-error" errors={e?.description} />
      </div>

      <ContactFields
        defaults={contactNow}
        errors={e}
        rows={other.rows}
        addRow={other.add}
        updateRow={other.update}
        removeRow={other.remove}
      />

      <fieldset>
        <legend className="label">
          Photos <span className="font-normal text-stone-500">({total}/{MAX_IMAGES} · JPEG, PNG or WebP; large photos are resized for you)</span>
        </legend>
        {total > 0 && (
          <ul className="mb-3 grid grid-cols-4 gap-2">
            {kept.map((img) => (
              <li key={img} className="relative aspect-square overflow-hidden rounded-lg bg-stone-100">
                <input type="hidden" name="keepImages" value={img} />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={initial?.imageUrls?.[img] ?? `/uploads/${img}`} alt="" className="h-full w-full object-cover" />
                <RemoveButton label="Remove this photo" onClick={() => setKept((k) => k.filter((x) => x !== img))} />
              </li>
            ))}
            {previews.map((p, i) => (
              <li key={p.key} className="relative aspect-square overflow-hidden rounded-lg bg-stone-100">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt="" className="h-full w-full object-cover" />
                <span className="absolute bottom-1 left-1 rounded bg-amber-500 px-1 text-[10px] font-semibold text-stone-950">
                  New
                </span>
                <RemoveButton
                  label={`Remove ${files[i]?.name ?? "this photo"}`}
                  onClick={() => setFiles((fs) => fs.filter((f) => fileKey(f) !== p.key))}
                />
              </li>
            ))}
          </ul>
        )}
        {/* The visible button adds photos; this input carries the full selection when the form submits. */}
        <input
          ref={fileInput}
          id="images"
          name="images"
          type="file"
          accept={TYPES.join(",")}
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
        />
        <label className="btn-secondary cursor-pointer has-[:disabled]:opacity-60" aria-disabled={total >= MAX_IMAGES}>
          {preparing ? "Preparing photos…" : total === 0 ? "Add photos" : "Add more photos"}
          <input
            type="file"
            accept={TYPES.join(",")}
            multiple
            disabled={total >= MAX_IMAGES || preparing}
            className="sr-only"
            aria-describedby="images-help"
            onChange={(ev) => {
              void addFiles(Array.from(ev.target.files ?? []));
              ev.target.value = "";
            }}
          />
        </label>
        <p id="images-help" className="mt-1 text-xs text-stone-500">
          Listings with clear photos get noticed much faster.
        </p>
        {fileError ? (
          <p role="alert" className="field-error">{fileError}</p>
        ) : (
          <FieldError errors={e?.images} />
        )}
      </fieldset>

      <SubmitButton pendingText="Saving…" disabled={preparing}>{submitLabel}</SubmitButton>
    </form>
  );
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-black/70 text-xs text-white hover:bg-black"
    >
      ✕
    </button>
  );
}
