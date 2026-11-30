// Editorial automation worker endpoint. Executes claimed plan, ingest and
// generation jobs through the @dvnt/editorial pipeline interfaces. Publish
// jobs are refused with 409 so the dispatcher routes them to editorial-publisher instead.
// Missing provider keys fail closed for generation: no generation, no fabricated content.
import { NextResponse } from "next/server";
import { verifyEditorialSecret, secretFromHeaders } from "@/lib/editorial/auth";
import { readBodyWithCap, parseJsonObject, validateDispatcherBody, BodyTooLargeError } from "@/lib/editorial/body";
import { createEditorialServiceClient, createSupabaseEditorialStore } from "@/lib/editorial/server-supabase";
import { executeWorkerJob } from "@/lib/editorial/worker-pipeline";

export const runtime = "nodejs";
export const maxDuration = 120;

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

  try {
    const client = createEditorialServiceClient(process.env);
    const store = createSupabaseEditorialStore(client);
    const result = await executeWorkerJob({ store, env: process.env }, body);
    return NextResponse.json(result.body, { status: result.status });
  } catch {
    return NextResponse.json({ ok: false, error: "worker_failed" }, { status: 500 });
  }
}
