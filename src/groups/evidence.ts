import { ApiError } from "../http/errors.ts";

// Parse without a base: Evidence must stand on its own, not resolve against a Group page.
export function parseEvidenceUrl(value: string): URL | null {
  if (value.length > 500) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

export function normalizeEvidenceUrl(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") {
    const url = value.trim();
    if (!url) return null;
    if (parseEvidenceUrl(url)) return url;
  }
  throw new ApiError(400, "invalid_evidence_url", "error.invalid_evidence_url");
}
