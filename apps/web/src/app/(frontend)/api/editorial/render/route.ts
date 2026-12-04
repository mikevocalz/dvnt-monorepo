// Editorial render worker endpoint. The dispatcher POSTs {jobId, idempotencyKey}
// with the x-editorial-render-secret header. Renders exactly one job's content
// unit through the brand template system and uploads the selected editorial webp cards
// to Bunny Storage. Horoscope content intentionally renders only the feed card. Bunny keys never leave this server module.
import { NextResponse } from "next/server";
import { verifyEditorialSecret, secretFromHeaders } from "@/lib/editorial/auth";
import { readBodyWithCap, parseJsonObject, validateDispatcherBody, BodyTooLargeError } from "@/lib/editorial/body";
import { createEditorialServiceClient, createSupabaseEditorialStore } from "@/lib/editorial/server-supabase";
import { bunnyConfigFromEnv, createBunnyUploader } from "@/lib/editorial/bunny";
import { loadEditorialFontsCached } from "@/lib/editorial/fonts";
import { executeRenderJob } from "@/lib/editorial/render-job";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  const secret = verifyEditorialSecret(secretFromHeaders(req.headers), process.env);
  if (!secret.ok) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  let text: string;
  try {
    text = await readBodyWithCap(req.body);
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      return NextResponse.json({ ok: false, error: "payload_too_large" }, { status: 413 });
    }
    return NextResponse.json({ ok: false, error: "body_read_failed" }, { status: 400 });
  }

  let body;
  try {
    body = validateDispatcherBody(parseJsonObject(text));
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_body" }, { status: 400 });
  }

  const bunny = bunnyConfigFromEnv(process.env);
  if (!bunny) {
    return NextResponse.json({ ok: false, error: "unconfigured", detail: "Bunny storage is not configured" }, { status: 503 });
  }

  try {
    const client = createEditorialServiceClient(process.env);
    const store = createSupabaseEditorialStore(client);
    const fonts = await loadEditorialFontsCached();
    const result = await executeRenderJob(
      { store, uploader: createBunnyUploader(bunny), fonts, env: process.env },
      body,
    );
    return NextResponse.json(result.body, { status: result.status });
  } catch {
    return NextResponse.json({ ok: false, error: "render_failed" }, { status: 500 });
  }
}
