import { parseEvidenceUrl } from "../groups/evidence.ts";
import type { Translate } from "../types.ts";

export function EvidenceLink({ url, t }: { url: string; t: Translate }) {
  const href = parseEvidenceUrl(url)?.href;
  if (!href) return null;
  return (
    <span class="evidence-link">
      <a href={href} target="_blank" rel="noopener noreferrer nofollow ugc">{t("task.evidence")}</a>
      {" "}<small class="muted">{t("task.self_reported")}</small>
    </span>
  );
}
