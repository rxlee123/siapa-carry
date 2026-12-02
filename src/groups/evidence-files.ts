import type { Database } from "bun:sqlite";
import { detectPhoto } from "../briefs/photo.ts";
import { ApiError } from "../http/errors.ts";
import { randomToken } from "../ids.ts";

export const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;
export const EVIDENCE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

const PDF_HEADER = [0x25, 0x50, 0x44, 0x46, 0x2d];
const ZIP_HEADER = [0x50, 0x4b, 0x03, 0x04];

const ZIP_MIMES: Record<string, string> = {
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".zip": "application/zip",
};

const TEXT_EXTENSIONS = new Set([".txt", ".md", ".csv"]);

const INLINE_MIMES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "text/plain; charset=utf-8",
]);

export function sanitizeFilename(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "evidence";
  const clean = base.replace(/[\x00-\x1f\x7f"\\;]+/g, "").trim();
  return (clean || "evidence").slice(0, 120);
}

export function detectEvidenceMime(filename: string, bytes: Uint8Array): string | null {
  const lower = filename.toLowerCase();
  const dot = lower.lastIndexOf(".");
  const ext = dot >= 0 ? lower.slice(dot) : "";

  const photo = detectPhoto(lower, Buffer.from(bytes));
  if (photo) return photo;

  if (ext === ".pdf" && bytes.length >= PDF_HEADER.length && PDF_HEADER.every((b, i) => bytes[i] === b)) {
    return "application/pdf";
  }

  const zipMime = ZIP_MIMES[ext];
  if (zipMime && bytes.length >= ZIP_HEADER.length && ZIP_HEADER.every((b, i) => bytes[i] === b)) {
    return zipMime;
  }

  if (TEXT_EXTENSIONS.has(ext) && !bytes.includes(0)) {
    return "text/plain; charset=utf-8";
  }

  return null;
}

export function isInlineEvidenceMime(mime: string): boolean {
  return INLINE_MIMES.has(mime);
}

export function saveEvidenceFile(
  db: Database,
  input: { groupId: string; taskId: number; filename: string; mimeType: string; data: Uint8Array; now: string },
): string {
  const id = randomToken(24);
  db.transaction(() => {
    db.query("DELETE FROM evidence_files WHERE task_id = $taskId").run({ taskId: input.taskId });
    db.query(
      `INSERT INTO evidence_files (id, group_id, task_id, filename, mime_type, data, created_at)
       VALUES ($id, $groupId, $taskId, $filename, $mimeType, $data, $now)`,
    ).run({
      id,
      groupId: input.groupId,
      taskId: input.taskId,
      filename: input.filename,
      mimeType: input.mimeType,
      data: input.data,
      now: input.now,
    });
  }).immediate();
  return id;
}

export function deleteTaskEvidenceFiles(db: Database, taskId: number, keepUrl: string | null = null): void {
  const keepToken = keepUrl ? /\/evidence\/([A-Za-z0-9_-]{16,64})$/.exec(keepUrl)?.[1] ?? null : null;
  if (keepToken) {
    db.query("DELETE FROM evidence_files WHERE task_id = $taskId AND id != $keepToken").run({ taskId, keepToken });
  } else {
    db.query("DELETE FROM evidence_files WHERE task_id = $taskId").run({ taskId });
  }
}

export type StoredEvidenceFile = {
  id: string;
  filename: string;
  mimeType: string;
  data: Uint8Array;
};

export function getEvidenceFile(db: Database, id: string): StoredEvidenceFile | null {
  if (!EVIDENCE_TOKEN_PATTERN.test(id)) return null;
  const row = db.query<StoredEvidenceFile, { id: string }>(
    "SELECT id, filename, mime_type AS mimeType, data FROM evidence_files WHERE id = $id",
  ).get({ id });
  return row ?? null;
}

export function unsupportedEvidenceFile(): ApiError {
  return new ApiError(400, "unsupported_file_type", "error.unsupported_evidence_file");
}
