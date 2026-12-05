import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { contactAccess, cleanHandle, handleLink, parseContact, readStoredOthers, type ContactFormInput } from "@/lib/contact";
import { normalizePhone } from "@/lib/phone";

const blank: ContactFormInput = {
  phone: "",
  email: "",
  preferred: "",
  visibility: "AFTER_ACCEPT",
  kinds: [],
  handles: [],
};

function form(patch: Partial<ContactFormInput>): ContactFormInput {
  return { ...blank, ...patch };
}

function errorsOf(input: ContactFormInput) {
  const result = parseContact(input);
  assert.equal(result.ok, false, "expected validation to fail");
  return result.ok ? {} : result.fieldErrors;
}

function dataOf(input: ContactFormInput) {
  const result = parseContact(input);
  assert.equal(result.ok, true, `expected validation to pass: ${JSON.stringify(!result.ok && result.fieldErrors)}`);
  if (!result.ok) throw new Error("unreachable");
  return result.data;
}

describe("phone numbers", () => {
  test("Indian mobile numbers are accepted in common forms", () => {
    assert.equal(normalizePhone("98765 43210"), "+919876543210");
    assert.equal(normalizePhone("+91 98765 43210"), "+919876543210");
    assert.equal(normalizePhone("09876543210"), "+919876543210");
  });

  test("invalid numbers are rejected with a message", () => {
    assert.deepEqual(Object.keys(errorsOf(form({ phone: "12345" }))), ["phone"]);
    assert.deepEqual(Object.keys(errorsOf(form({ phone: "5876543210" }))), ["phone"]);
  });

  test("a phone number is optional", () => {
    assert.equal(dataOf(blank).phone, null);
  });
});

describe("emails and other contacts", () => {
  test("a valid email is kept and a bad one is rejected", () => {
    assert.equal(dataOf(form({ email: " seller@example.com ", preferred: "EMAIL" })).email, "seller@example.com");
    assert.deepEqual(Object.keys(errorsOf(form({ email: "not-an-email" }))), ["email"]);
  });

  test("Telegram and Instagram handles drop a leading @ and are checked", () => {
    const data = dataOf(
      form({
        kinds: ["TELEGRAM", "INSTAGRAM"],
        handles: ["@seller_1", "seller.shop"],
        preferred: "TELEGRAM",
      }),
    );
    assert.deepEqual(data.others, [
      { kind: "TELEGRAM", handle: "seller_1" },
      { kind: "INSTAGRAM", handle: "seller.shop" },
    ]);
    assert.ok(errorsOf(form({ kinds: ["TELEGRAM"], handles: ["1bad"] })).otherHandle);
    assert.ok(errorsOf(form({ kinds: ["INSTAGRAM"], handles: ["bad..name"] })).otherHandle);
  });

  test("an empty other-contact row is ignored", () => {
    const data = dataOf(form({ kinds: ["OTHER"], handles: ["   "], email: "a@b.co", preferred: "EMAIL" }));
    assert.deepEqual(data.others, []);
  });

  test("more than three other contacts are refused", () => {
    const errors = errorsOf(
      form({
        kinds: ["OTHER", "OTHER", "OTHER", "OTHER"],
        handles: ["Discord", "Website", "Hostel block", "Signal"],
      }),
    );
    assert.ok(errors.otherHandle?.length);
  });

  test("an unknown contact type is refused", () => {
    assert.ok(errorsOf(form({ kinds: ["FAX"], handles: ["12345"] })).otherHandle);
  });

  test("free text is cleaned of control characters and length-checked", () => {
    assert.deepEqual(cleanHandle("OTHER", "  Hostel   block\u0007 C "), { ok: true, value: "Hostel block C" });
    assert.equal(cleanHandle("OTHER", "x").ok, false);
  });
});

describe("preferred contact method", () => {
  test("a seller with contact details must choose a preferred method", () => {
    assert.ok(errorsOf(form({ email: "a@b.co" })).preferredContact);
  });

  test("the preferred method must match a contact that was filled in", () => {
    assert.ok(errorsOf(form({ preferred: "WHATSAPP", email: "a@b.co" })).preferredContact);
    assert.ok(errorsOf(form({ preferred: "EMAIL", phone: "98765 43210" })).preferredContact);
    assert.ok(errorsOf(form({ preferred: "TELEGRAM", email: "a@b.co" })).preferredContact);
    assert.ok(errorsOf(form({ preferred: "OTHER", email: "a@b.co" })).preferredContact);
  });

  test("a matching preferred method is accepted", () => {
    assert.equal(dataOf(form({ preferred: "WHATSAPP", phone: "98765 43210" })).preferred, "WHATSAPP");
    assert.equal(dataOf(form({ preferred: "EMAIL", email: "a@b.co" })).preferred, "EMAIL");
    assert.equal(dataOf(form({ preferred: "OTHER", kinds: ["INSTAGRAM"], handles: ["shop"] })).preferred, "OTHER");
  });

  test("names that only exist on the object prototype are not accepted", () => {
    assert.ok(errorsOf(form({ preferred: "constructor", email: "a@b.co" })).preferredContact);
    assert.ok(errorsOf(form({ visibility: "toString" })).contactVisibility);
  });

  test("a listing with no contact details needs no preferred method", () => {
    assert.equal(dataOf(blank).preferred, null);
  });
});

describe("visibility", () => {
  test("an unknown visibility is refused", () => {
    assert.ok(errorsOf(form({ visibility: "EVERYONE" })).contactVisibility);
  });

  test("a missing visibility is refused rather than defaulted to public", () => {
    assert.ok(errorsOf(form({ visibility: "" })).contactVisibility);
  });
});

describe("who can see contact details", () => {
  const verified = { emailVerified: true };
  const unverified = { emailVerified: false };

  test("chat-only details are never shown, even to verified students", () => {
    for (const viewer of [null, unverified, verified]) {
      assert.deepEqual(contactAccess("CHAT_ONLY", viewer), { kind: "private" });
    }
  });

  test("after-accept details are not shown before a request is accepted", () => {
    for (const viewer of [null, unverified, verified]) {
      assert.deepEqual(contactAccess("AFTER_ACCEPT", viewer), { kind: "after_accept" });
    }
  });

  test("public details need a signed-in, verified student", () => {
    assert.deepEqual(contactAccess("PUBLIC", null), { kind: "sign_in" });
    assert.deepEqual(contactAccess("PUBLIC", unverified), { kind: "verify" });
    assert.deepEqual(contactAccess("PUBLIC", verified), { kind: "shown" });
  });
});

describe("stored data", () => {
  test("well-formed stored handles are read back", () => {
    assert.deepEqual(readStoredOthers([{ kind: "TELEGRAM", handle: "shop" }]), [{ kind: "TELEGRAM", handle: "shop" }]);
  });

  test("malformed or oversized stored data is ignored, not shown", () => {
    assert.deepEqual(readStoredOthers(null), []);
    assert.deepEqual(readStoredOthers("<script>"), []);
    assert.deepEqual(readStoredOthers([{ kind: "FAX", handle: "1" }]), []);
    assert.deepEqual(readStoredOthers(Array(4).fill({ kind: "OTHER", handle: "x" })), []);
  });

  test("only Telegram and Instagram handles become links", () => {
    assert.equal(handleLink({ kind: "TELEGRAM", handle: "shop" }), "https://t.me/shop");
    assert.equal(handleLink({ kind: "INSTAGRAM", handle: "shop" }), "https://www.instagram.com/shop/");
    assert.equal(handleLink({ kind: "OTHER", handle: "javascript:alert(1)" }), null);
  });
});
