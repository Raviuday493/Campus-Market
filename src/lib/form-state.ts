/** What a form's Server Action returns: a message, per-field errors, and the values to refill. */
export type FormState = {
  error?: string;
  fieldErrors?: Record<string, string[] | undefined>;
  values?: Record<string, string>;
} | undefined;
