import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import JSZip from "jszip";
import mammoth from "mammoth";
import { extractText, getDocumentProxy, getResolvedPDFJS } from "unpdf";
import type { ImageMime } from "../ai/index.ts";
import { requireAccount } from "../auth/session.ts";
import { detectPhoto, photoDimensions } from "../briefs/photo.ts";
import { ApiError } from "../http/errors.ts";
import { rateLimit } from "../http/rate-limit.ts";
import { instance } from "../instance.ts";
import type { AppEnv } from "../types.ts";
import { recordAiCall, requireAiCallRoom, runAiCall } from "./ai-call.ts";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
// Allow room for the multipart boundary and headers, then apply the exact limit to the file.
const MAX_REQUEST_BYTES = MAX_FILE_BYTES + 64 * 1024;
export const MAX_BRIEF_LENGTH = 20_000;
const MAX_IMAGE_PIXELS = 8_000_000;

const PDF_HEADER = [0x25, 0x50, 0x44, 0x46, 0x2d];
const ZIP_HEADER = [0x50, 0x4b, 0x03, 0x04];
const unsupportedFile = () => new ApiError(400, "unsupported_file_type", "error.unsupported_file_type");

async function readPdf(bytes: Uint8Array): Promise<{ text: string; hasImages: boolean }> {
  // PDF.js can transfer ownership of its input. Keep the original for vision reads.
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0, stopAtErrors: true });
  try {
    const [{ text }, { OPS }] = await Promise.all([extractText(pdf, { mergePages: true }), getResolvedPDFJS()]);
    const imageOps = new Set<number>([
      OPS.paintImageXObject,
      OPS.paintInlineImageXObject,
      OPS.paintImageMaskXObject,
      OPS.paintImageXObjectRepeat,
    ]);
    let hasImages = false;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const ops = await page.getOperatorList();
      if (ops.fnArray.some((fn: number) => imageOps.has(fn))) {
        hasImages = true;
        break;
      }
    }
    return { text, hasImages };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

async function readDocx(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const document = zip.file("word/document.xml");
  if (document?.unsafeOriginalName !== "word/document.xml") throw unsupportedFile();
  return (await mammoth.extractRawText({ buffer })).value;
}

function normalizeText(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/\0/g, "").normalize("NFC").trim();
}

export function createBriefRoutes() {
  const routes = new Hono<AppEnv>();
  const limitUploads = rateLimit({ name: "brief-uploads", limit: 10, windowMs: 60 * 60_000 });
  routes.post("/api/briefs/extract", limitUploads, async (c, next) => {
    requireAccount(c);
    const type = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (type !== "multipart/form-data") throw new ApiError(415, "bad_content_type", "error.bad_content_type");
    await next();
  }, bodyLimit({ maxSize: MAX_REQUEST_BYTES }), async (c) => {
    let form: FormData;
    try {
      form = await c.req.formData();
    } catch {
      throw new ApiError(400, "bad_request", "error.bad_request");
    }
    const parts: unknown[] = [...form.values()];
    const files = parts.filter((value): value is File => value instanceof File);
    const file = files[0];
    if (!file || files.length !== 1) throw new ApiError(400, "invalid_upload", "error.invalid_upload");
    if (file.size > MAX_FILE_BYTES) throw new ApiError(413, "payload_too_large", "error.payload_too_large");

    const buffer = Buffer.from(await file.arrayBuffer());
    const name = file.name.toLowerCase();
    const pdf = name.endsWith(".pdf") && PDF_HEADER.every((byte, index) => buffer[index] === byte);
    const docx = name.endsWith(".docx") && ZIP_HEADER.every((byte, index) => buffer[index] === byte);
    const photo = detectPhoto(name, buffer);
    const { ai, db, now } = c.var.deps;
    const imageBriefs = instance.imageBriefs && ai.available;
    let text = "";
    let pdfHasImages = false;
    if (photo) {
      const dimensions = photoDimensions(buffer, photo);
      if (!dimensions) throw new ApiError(400, "invalid_image", "error.invalid_image");
      if (dimensions.width * dimensions.height > MAX_IMAGE_PIXELS) {
        throw new ApiError(400, "image_too_large", "error.image_too_large");
      }
    } else if (pdf || docx) {
      try {
        if (pdf) {
          const parsed = await readPdf(buffer);
          text = normalizeText(parsed.text);
          pdfHasImages = parsed.hasImages;
        } else {
          text = normalizeText(await readDocx(buffer));
        }
      } catch {
        // Parser failures can carry content from the upload. Do not log them.
        throw unsupportedFile();
      }
    } else {
      if (imageBriefs) throw new ApiError(400, "unsupported_file_type", "error.unsupported_brief_type");
      throw unsupportedFile();
    }

    const mime: ImageMime | undefined = photo
      ?? (pdf && (!text || (pdfHasImages && imageBriefs)) ? "application/pdf" : undefined);
    if (mime) {
      if (!imageBriefs) throw new ApiError(503, "ai_unavailable", "brief.images_off");
      const { id: accountId } = requireAccount(c);
      const time = now();
      db.transaction(() => {
        requireAiCallRoom(db, accountId, time);
        recordAiCall(db, accountId, null, "image", time);
      }).immediate();
      text = normalizeText(await runAiCall(c, "image", (signal) => ai.readImage(buffer, mime, signal)));
    }
    const truncated = text.length > MAX_BRIEF_LENGTH;
    if (truncated) text = text.slice(0, MAX_BRIEF_LENGTH).replace(/[\uD800-\uDBFF]$/, "");
    return c.json({ text, truncated });
  });
  return routes;
}
