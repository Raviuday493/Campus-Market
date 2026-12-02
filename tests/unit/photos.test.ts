import "../helpers/env";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { MOCK_CLOUD, startMockCloudinary } from "../helpers/mock-cloudinary";
import { cloudinaryUrl, publicIdFor, signParams } from "@/lib/cloudinary";
import { configProblems } from "@/lib/config";
import { photo } from "@/lib/photo";
import { deleteImages, saveImages } from "@/lib/uploads";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const png = (name = "photo.png") => new File([PNG], name, { type: "image/png" });

let mock: Awaited<ReturnType<typeof startMockCloudinary>>;
const saved = { ...process.env };
const quiet = console.error;

before(async () => {
  mock = await startMockCloudinary();
});
after(async () => {
  await mock.close();
});
beforeEach(() => {
  for (const k of Object.keys(mock.env)) delete process.env[k];
  console.error = quiet;
});

describe("Cloudinary signing", () => {
  test("matches the example in Cloudinary's documentation", () => {
    assert.equal(
      signParams(
        { eager: "w_400,h_300,c_pad|w_260,h_200,c_crop", public_id: "sample_image", timestamp: 1315060510 },
        "abcd",
      ),
      "bfd09f95f331f558cbd1320e67aa8d488770583e",
    );
  });

  test("photos keep their stored name and get resized delivery URLs", () => {
    assert.equal(publicIdFor("0b7c6f2e-1111-4222-8333-944445555666.jpg"), "campus-marketplace/0b7c6f2e-1111-4222-8333-944445555666");
    assert.equal(
      cloudinaryUrl("demo", "abc.png", 800),
      "https://res.cloudinary.com/demo/image/upload/c_limit,w_800,f_auto,q_auto/campus-marketplace/abc",
    );
  });
});

describe("photo storage", () => {
  test("without Cloudinary, photos are written to the uploads folder", async () => {
    const dir = process.env.UPLOAD_DIR!;
    assert.ok(dir.startsWith(os.tmpdir()), "tests use a temporary uploads folder");
    const result = await saveImages([png()]);
    assert.ok("names" in result);
    assert.deepEqual(fs.readFileSync(path.join(dir, result.names[0])), PNG);
    assert.deepEqual(photo(result.names[0], 400), { src: `/uploads/${result.names[0]}`, unoptimized: false });
    await deleteImages(result.names);
    assert.equal(fs.existsSync(path.join(dir, result.names[0])), false);
  });

  test("with Cloudinary, photos are uploaded with a valid signature and served from Cloudinary", async () => {
    Object.assign(process.env, mock.env);
    const result = await saveImages([png("a.png"), png("b.png")]);
    assert.ok("names" in result, JSON.stringify(result));
    assert.equal(result.names.length, 2);
    for (const name of result.names) {
      assert.match(name, /^[0-9a-f-]{36}\.png$/);
      assert.deepEqual(mock.uploads.get(publicIdFor(name)), PNG);
      const p = photo(name, 1600);
      assert.equal(p.unoptimized, true);
      assert.equal(p.src, cloudinaryUrl(MOCK_CLOUD.cloudName, name, 1600));
    }
    assert.deepEqual(mock.rejected, []);

    await deleteImages(result.names);
    for (const name of result.names) {
      assert.ok(mock.destroyed.includes(publicIdFor(name)));
      assert.ok(!mock.uploads.has(publicIdFor(name)));
    }
  });

  test("names we didn't generate are never sent to Cloudinary for deletion", async () => {
    Object.assign(process.env, mock.env);
    const before = mock.destroyed.length;
    await deleteImages(["../../etc/passwd", "campus-marketplace/other", "x.png"]);
    assert.equal(mock.destroyed.length, before);
  });

  test("a failed upload removes the photos that did upload and returns a friendly error", async () => {
    Object.assign(process.env, mock.env);
    const logs: string[] = [];
    console.error = (...a: unknown[]) => logs.push(a.join(" "));
    const count = mock.uploads.size;
    mock.failNext(1);
    const result = await saveImages([png("a.png"), png("b.png"), png("c.png")]);
    assert.deepEqual(result, { error: "We couldn't upload your photos just now. Please try again in a moment." });
    assert.equal(mock.uploads.size, count, "no orphaned photos left on Cloudinary");
    assert.ok(logs.some((l) => l.includes("Cloudinary upload failed: HTTP 500")));
    assert.ok(!logs.some((l) => l.includes(MOCK_CLOUD.apiSecret)), "the secret is never logged");
  });

  test("a wrong secret is rejected by the signature check", async () => {
    Object.assign(process.env, mock.env, { CLOUDINARY_API_SECRET: "wrong-secret" });
    console.error = () => {};
    const result = await saveImages([png()]);
    assert.ok("error" in result);
    assert.ok(mock.rejected.includes("upload"));
  });

  test("files that aren't images are refused before anything is uploaded", async () => {
    Object.assign(process.env, mock.env);
    const count = mock.uploads.size;
    const result = await saveImages([new File(["<script>alert(1)</script>"], "x.png", { type: "image/png" })]);
    assert.ok("error" in result);
    assert.equal(mock.uploads.size, count);
  });

  test("a non-loopback API override is refused", async () => {
    Object.assign(process.env, mock.env, { CLOUDINARY_API_BASE_URL: "http://evil.example" });
    console.error = () => {};
    const result = await saveImages([png()]);
    assert.ok("error" in result);
  });
});

describe("photo configuration", () => {
  const good = {
    DATABASE_URL: "postgresql://x",
    SESSION_SECRET: "x".repeat(32),
    ALLOWED_EMAIL_DOMAINS: "example.edu",
    RESEND_API_KEY: "re_x",
    EMAIL_FROM: "a@b.c",
    CLIENT_IP_HEADER: "x-real-ip",
  };
  const restore = () => {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  };

  test("half-configured Cloudinary is reported", () => {
    Object.assign(process.env, good, { CLOUDINARY_CLOUD_NAME: "x" });
    assert.match(configProblems().join(), /CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET/);
    restore();
  });

  test("on Vercel, Cloudinary is required; elsewhere local disk is allowed", () => {
    Object.assign(process.env, good);
    delete process.env.VERCEL;
    assert.deepEqual(configProblems(), []);
    process.env.VERCEL = "1";
    assert.match(configProblems().join(), /Vercel has no lasting disk/);
    Object.assign(process.env, mock.env);
    assert.deepEqual(configProblems(), []);
    restore();
  });
});
