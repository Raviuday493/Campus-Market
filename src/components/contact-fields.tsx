import { FieldError, invalidProps } from "./field-error";

/** The single contact field on the listing form. Required: buyers call or text this number. */
export function ContactFields({ phone, errors }: { phone: string; errors?: string[] }) {
  return (
    <div>
      <label className="label" htmlFor="phone">
        Contact Number <span className="text-red-600" aria-hidden>*</span>
      </label>
      <input
        id="phone"
        name="phone"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        required
        placeholder="98765 43210"
        defaultValue={phone}
        className="input"
        aria-describedby="phone-help phone-error"
        {...invalidProps("phone", errors)}
      />
      <p id="phone-help" className="mt-1 text-xs text-stone-500">
        Buyers will see this number and can call you. Indian mobile numbers only.
      </p>
      <FieldError id="phone-error" errors={errors} />
    </div>
  );
}
