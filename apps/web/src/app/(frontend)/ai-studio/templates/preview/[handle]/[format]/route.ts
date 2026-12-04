import type { AccountHandle } from "@dvnt/editorial/accounts";
import { cosmicSignPreviewInputFor, editorialPreviewInputForHandle } from "@/lib/editorial/preview-fixtures";
import type { ZodiacSign } from "@/lib/editorial/cosmic-signs";
import {
  isEditorialPreviewFormat,
  normalizeEditorialPreviewHandle,
  renderEditorialTemplatePreviewImage,
} from "@/lib/editorial/preview-render";
import { requireStudioAccess } from "@/lib/ai-studio/server";
import { generateEditorialPreviewArtwork } from "@/lib/editorial/preview-artwork";
import type { TemplateFormat } from "@/components/editorial/templates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const renderCache = new Map<string, Promise<Buffer>>();

function isZodiacSign(value: string | null): value is ZodiacSign {
  return value === "aries" || value === "taurus" || value === "gemini" || value === "cancer" || value === "leo" || value === "virgo" || value === "libra" || value === "scorpio" || value === "sagittarius" || value === "capricorn" || value === "aquarius" || value === "pisces";
}

async function cachedRender(handle: AccountHandle, format: TemplateFormat, sign: ZodiacSign | null, useOpenAiArtwork: boolean) {
  const key = `${handle}:${format}:${sign ?? "default"}:${useOpenAiArtwork ? "openai" : "vector"}`;
  let render = renderCache.get(key);
  if (!render) {
    render = (async () => {
      const baseInput = sign && handle === "@dvntcosmic" ? cosmicSignPreviewInputFor(sign) : editorialPreviewInputForHandle(handle);
      let input = baseInput;
      if (useOpenAiArtwork) {
        try {
          const artwork = await generateEditorialPreviewArtwork({
            handle,
            ...(sign || handle === "@dvntcosmic" ? { sign: sign ?? "aries" } : {}),
            format,
            headline: baseInput.headline,
            summary: baseInput.summary,
            kicker: baseInput.kicker,
            dateLabel: baseInput.dateLabel,
          });
          if (artwork) {
            input = {
              ...baseInput,
              artwork: {
                url: artwork.dataUri,
                altText: `${baseInput.altText} AI-generated artwork.`,
                attribution: `AI artwork · ${artwork.provider}`,
                width: artwork.width,
                height: artwork.height,
              },
            };
          }
        } catch (error) {
          console.warn("editorial preview artwork fallback", error instanceof Error ? error.message : "unknown");
        }
      }
      return renderEditorialTemplatePreviewImage(input, format);
    })();
    renderCache.set(key, render);
    render.catch(() => renderCache.delete(key));
  }
  return render;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ handle: string; format: string }> },
) {
  const access = await requireStudioAccess("read");
  if (!access.ok) {
    return Response.json({ ok: false, error: access.reason }, { status: access.status });
  }

  const { handle: rawHandle, format: rawFormat } = await params;
  const searchParams = new URL(request.url).searchParams;
  const rawSign = searchParams.get("sign");
  const useOpenAiArtwork = searchParams.get("artwork") === "openai";
  const sign = isZodiacSign(rawSign) ? rawSign : null;
  const handle = normalizeEditorialPreviewHandle(rawHandle);
  if (!handle || !isEditorialPreviewFormat(rawFormat)) {
    return Response.json({ ok: false, error: "preview_not_found" }, { status: 404 });
  }

  try {
    const webp = await cachedRender(handle, rawFormat, sign, useOpenAiArtwork);
    return new Response(new Uint8Array(webp), {
      headers: {
        "Content-Type": "image/webp",
        "Content-Length": String(webp.byteLength),
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch {
    return Response.json({ ok: false, error: "preview_render_failed" }, { status: 500 });
  }
}
