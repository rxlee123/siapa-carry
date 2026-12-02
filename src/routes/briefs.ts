import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import JSZip from "jszip";
import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";
import { requireAccount } from "../auth/session.ts";
import { ApiError } from "../http/errors.ts";
import { rateLimit } from "../http/rate-limit.ts";
import type { AppEnv } from "../types.ts";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
// Allow room for the multipart boundary and headers, then apply the exact limit to the file.
const MAX_REQUEST_BYTES = MAX_FILE_BYTES + 64 * 1024;
export const MAX_BRIEF_LENGTH = 20_000;

const PDF_HEADER = [0x25, 0x50, 0x44, 0x46, 0x2d];
const ZIP_HEADER = [0x50, 0x4b, 0x03, 0x04];
const unsupportedFile = () => new ApiError(400, "unsupported_file_type", "error.unsupported_file_type");

async function readPdf(bytes: Uint8Array): Promise<string> {
  const pdf = await getDocumentProxy(bytes, { verbosity: 0, stopAtErrors: true });
  try {
    return (await extractText(pdf, { mergePages: true })).text;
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

export function createBriefRoutes() {
  const routes = new Hono<AppEnv>();
  const limitUploads = rateLimit({ name: "brief-uploads", limit: 30, windowMs: 60 * 60_000 });
  routes.post("/api/briefs/extract", async (c, next) => {
    requireAccount(c);
    const type = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (type !== "multipart/form-data") throw new ApiError(415, "bad_content_type", "error.bad_content_type");
    await next();
  }, limitUploads, bodyLimit({ maxSize: MAX_REQUEST_BYTES }), async (c) => {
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
    if (!pdf && !docx) throw unsupportedFile();

    let text: string;
    try {
      text = pdf ? await readPdf(buffer) : await readDocx(buffer);
    } catch {
      // Parser failures can carry content from the upload. Return a translated error without logging them.
      throw unsupportedFile();
    }
    text = text.replace(/\r\n?/g, "\n").replace(/\0/g, "").normalize("NFC").trim();
    if (pdf && !text) throw new ApiError(422, "pdf_no_text", "error.pdf_no_text");
    const truncated = text.length > MAX_BRIEF_LENGTH;
    if (truncated) text = text.slice(0, MAX_BRIEF_LENGTH).replace(/[\uD800-\uDBFF]$/, "");
    return c.json({ text, truncated });
  });
  return routes;
}
