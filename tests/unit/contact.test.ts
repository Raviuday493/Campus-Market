import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { parseContactNumber } from "@/lib/contact";

describe("contact number", () => {
  test("common Indian mobile formats are accepted and stored as +91", () => {
    assert.deepEqual(parseContactNumber("98765 43210"), { ok: true, value: "+919876543210" });
    assert.deepEqual(parseContactNumber("+91 98765 43210"), { ok: true, value: "+919876543210" });
    assert.deepEqual(parseContactNumber("09876543210"), { ok: true, value: "+919876543210" });
    assert.deepEqual(parseContactNumber(" 9876543210 "), { ok: true, value: "+919876543210" });
  });

  test("valid international numbers with a + are accepted too", () => {
    assert.deepEqual(parseContactNumber("+1 415 555 0100"), { ok: true, value: "+14155550100" });
  });

  test("a missing number is refused with a clear message", () => {
    for (const empty of ["", "   ", null, undefined]) {
      const result = parseContactNumber(empty);
      assert.equal(result.ok, false);
      if (!result.ok) assert.match(result.error, /Enter a contact number/);
    }
  });

  test("invalid numbers are refused", () => {
    for (const bad of ["12345", "5876543210", "98765 4321a", "98765432101234"]) {
      const result = parseContactNumber(bad);
      assert.equal(result.ok, false, `${bad} should be refused`);
    }
  });
});
