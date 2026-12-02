// A stand-in for Cloudinary's upload API. It checks request signatures the
// way Cloudinary does, so a signing bug fails the tests.
import { createHash } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

export const MOCK_CLOUD = { cloudName: "test-cloud", apiKey: "111222333", apiSecret: "test-secret-abc" };

export async function startMockCloudinary() {
  const uploads = new Map<string, Buffer>();
  const destroyed: string[] = [];
  const rejected: string[] = [];
  let failuresLeft = 0;

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const match = /^\/v1_1\/([^/]+)\/image\/(upload|destroy)$/.exec(req.url ?? "");
    const reply = (status: number, body: object) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.method !== "POST" || !match || match[1] !== MOCK_CLOUD.cloudName) return reply(404, { error: { message: "not found" } });

    const form = await new Request("http://mock", {
      method: "POST",
      headers: req.headers as Record<string, string>,
      body: Buffer.concat(chunks),
    }).formData();
    const params: Record<string, string> = {};
    for (const [k, v] of form) if (typeof v === "string" && !["api_key", "signature", "file"].includes(k)) params[k] = v;
    const expected = createHash("sha1")
      .update(Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("&") + MOCK_CLOUD.apiSecret)
      .digest("hex");
    if (form.get("api_key") !== MOCK_CLOUD.apiKey || form.get("signature") !== expected) {
      rejected.push(match[2]);
      return reply(401, { error: { message: "Invalid Signature" } });
    }
    if (Math.abs(Date.now() / 1000 - Number(params.timestamp)) > 3600) return reply(400, { error: { message: "Stale request" } });
    if (failuresLeft > 0) {
      failuresLeft--;
      return reply(500, { error: { message: "mock failure" } });
    }
    if (match[2] === "upload") {
      const file = form.get("file");
      if (!(file instanceof Blob)) return reply(400, { error: { message: "Missing file" } });
      uploads.set(params.public_id, Buffer.from(await file.arrayBuffer()));
      return reply(200, { public_id: params.public_id });
    }
    destroyed.push(params.public_id);
    const existed = uploads.delete(params.public_id);
    return reply(200, { result: existed ? "ok" : "not found" });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    env: {
      CLOUDINARY_CLOUD_NAME: MOCK_CLOUD.cloudName,
      CLOUDINARY_API_KEY: MOCK_CLOUD.apiKey,
      CLOUDINARY_API_SECRET: MOCK_CLOUD.apiSecret,
      CLOUDINARY_API_BASE_URL: `http://127.0.0.1:${port}`,
    },
    uploads,
    destroyed,
    rejected,
    failNext(n = 1) {
      failuresLeft = n;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
