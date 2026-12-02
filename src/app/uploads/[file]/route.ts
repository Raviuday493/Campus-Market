import { readFile } from "node:fs/promises";
import path from "node:path";
import { CONTENT_TYPES, UPLOAD_DIR, UPLOAD_NAME } from "@/lib/uploads";

export async function GET(
  _req: Request,
  { params }: RouteContext<"/uploads/[file]">,
) {
  const { file } = await params;
  if (!UPLOAD_NAME.test(file)) return new Response("Not found", { status: 404 });
  try {
    const bytes = await readFile(path.join(/*turbopackIgnore: true*/ UPLOAD_DIR, file));
    const ext = file.split(".").pop()!;
    return new Response(bytes, {
      headers: {
        "Content-Type": CONTENT_TYPES[ext],
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
