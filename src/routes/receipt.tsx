import { Hono } from "hono";
import { ReceiptPage } from "../pages/receipt.tsx";
import { buildReceiptCardData } from "../receipt-card.ts";
import { readReceipt } from "../receipt.ts";
import type { AppEnv } from "../types.ts";

export const receiptRoute = new Hono<AppEnv>();

receiptRoute.get("/g/:id/receipt", (c) => {
  const { deps, account, locale, t } = c.var;
  const receipt = readReceipt(deps.db, c.req.param("id"), deps.now(), t);
  const card = buildReceiptCardData(receipt, deps.config.publicUrl, t);
  return c.html(<ReceiptPage receipt={receipt} card={card} account={account} locale={locale} t={t} />);
});
