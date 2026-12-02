import { instance } from "./instance.ts";
import type { Receipt } from "./receipt.ts";
import type { Translate } from "./types.ts";

export { receiptCardLayout, truncateName, wrapTitle } from "../public/receipt-card.js";

export function buildReceiptCardData(receipt: Receipt, publicUrl: string, t: Translate) {
  // Allowlist shareable fields. Never serialize the Group or a Member/Task record.
  return {
    title: receipt.group.title,
    members: receipt.members.slice(0, 12).map(({ displayName, sharePercent, totalEffort, doneTasks }, colorIndex) => ({
      displayName, sharePercent, totalEffort, doneCount: doneTasks.length, colorIndex,
    })),
    tagline: t("receipt.card_tagline", { name: instance.name }),
    host: new URL(publicUrl).host,
  };
}

export type ReceiptCardData = ReturnType<typeof buildReceiptCardData>;
