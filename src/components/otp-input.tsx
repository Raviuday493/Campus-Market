"use client";

import { useRef, useState } from "react";

const LENGTH = 6;

/**
 * Six single-digit boxes that behave like one field: typing advances,
 * Backspace goes back, arrow keys move, and pasting (or SMS/email autofill)
 * a full code fills every box. The combined value is submitted as `name`.
 */
export function OtpInput({
  name,
  labelledBy,
  disabled,
  invalid,
  onComplete,
}: {
  name: string;
  labelledBy: string;
  disabled?: boolean;
  invalid?: boolean;
  onComplete?: () => void;
}) {
  const [digits, setDigits] = useState<string[]>(Array(LENGTH).fill(""));
  const refs = useRef<(HTMLInputElement | null)[]>([]);

  const focus = (i: number) => refs.current[Math.max(0, Math.min(LENGTH - 1, i))]?.focus();

  function fill(from: number, text: string) {
    const incoming = text.replace(/\D/g, "").slice(0, LENGTH - from).split("");
    if (incoming.length === 0) return;
    const next = [...digits];
    incoming.forEach((d, k) => (next[from + k] = d));
    setDigits(next);
    const last = from + incoming.length;
    focus(last >= LENGTH ? LENGTH - 1 : last);
    if (next.every(Boolean)) {
      // Let React commit the hidden input's value before submitting.
      requestAnimationFrame(() => onComplete?.());
    }
  }

  return (
    <div role="group" aria-labelledby={labelledBy} className="flex justify-between gap-2 sm:gap-3">
      <input type="hidden" name={name} value={digits.join("")} />
      {digits.map((digit, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          value={digit}
          disabled={disabled}
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          autoFocus={i === 0}
          maxLength={i === 0 ? LENGTH : 1}
          aria-label={`Digit ${i + 1} of ${LENGTH}`}
          aria-invalid={invalid || undefined}
          className={`h-12 w-full min-w-0 rounded-lg border bg-white text-center font-mono text-xl font-semibold outline-none transition focus:border-amber-500 focus:ring-2 focus:ring-amber-200 disabled:opacity-60 sm:h-14 sm:text-2xl ${
            invalid ? "border-red-400" : "border-stone-300"
          }`}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const value = e.target.value;
            if (value === "") {
              const next = [...digits];
              next[i] = "";
              setDigits(next);
              return;
            }
            // One new key next to an existing digit: keep only the new one.
            // Anything longer is autofill dropping in the whole code.
            const typed =
              digit && value.length === 2 && value.includes(digit) ? value.replace(digit, "") : value;
            fill(i, typed);
          }}
          onKeyDown={(e) => {
            if (e.key === "Backspace" && !digit && i > 0) {
              e.preventDefault();
              const next = [...digits];
              next[i - 1] = "";
              setDigits(next);
              focus(i - 1);
            } else if (e.key === "ArrowLeft") {
              e.preventDefault();
              focus(i - 1);
            } else if (e.key === "ArrowRight") {
              e.preventDefault();
              focus(i + 1);
            }
          }}
          onPaste={(e) => {
            e.preventDefault();
            fill(i, e.clipboardData.getData("text"));
          }}
        />
      ))}
    </div>
  );
}
