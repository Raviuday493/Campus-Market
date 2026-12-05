import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { hashManageToken, isManageTokenFormat, newManageToken, tokenMatches } from "@/lib/manage-token";

describe("management tokens", () => {
  test("each listing gets a long, unique, URL-safe token", () => {
    const a = newManageToken();
    const b = newManageToken();
    assert.notEqual(a.token, b.token);
    assert.match(a.token, /^[A-Za-z0-9_-]{43}$/, "256 random bits, base64url");
    assert.equal(isManageTokenFormat(a.token), true);
  });

  test("only a SHA-256 hash is stored, never the token", () => {
    const { token, hash } = newManageToken();
    assert.match(hash, /^[a-f0-9]{64}$/);
    assert.equal(hash, hashManageToken(token));
    assert.ok(!hash.includes(token));
  });

  test("the right token matches its listing, and no other", () => {
    const a = newManageToken();
    const b = newManageToken();
    assert.equal(tokenMatches(a.token, a.hash), true);
    assert.equal(tokenMatches(b.token, a.hash), false, "another seller's token does not open this listing");
  });

  test("malformed, missing or tampered tokens never match", () => {
    const { token, hash } = newManageToken();
    for (const bad of ["", "short", token + "x", token.slice(1), token.replace(/.$/, "A") + " ", null, undefined, 42]) {
      assert.equal(tokenMatches(bad as unknown, hash), false, `${String(bad)} should not match`);
    }
    assert.equal(tokenMatches(token, null), false, "a listing with no token can't be managed by anyone");
    assert.equal(tokenMatches(token, "not-a-hash"), false);
  });
});
