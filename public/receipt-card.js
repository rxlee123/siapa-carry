const WIDTH = 1080;
const HEIGHT = 1350;
const MARGIN = 64;
const CONTENT_WIDTH = WIDTH - 2 * MARGIN;
const ELLIPSIS = "…";
const graphemes = typeof Intl.Segmenter === "function" ? new Intl.Segmenter() : null;

/** @param {string} text */
function characters(text) {
  return graphemes ? Array.from(graphemes.segment(text), ({ segment }) => segment) : Array.from(text);
}

/**
 * @param {string} text
 * @param {number} limit Maximum graphemes, including the ellipsis.
 * @param {number} width Available pixel width.
 * @param {(text: string) => number} measure
 */
export function truncateName(text, limit, width, measure) {
  const clean = text.replace(/\s+/gu, " ").trim();
  const parts = characters(clean);
  if (parts.length <= limit && measure(clean) <= width) return clean;
  for (let count = Math.min(parts.length - 1, limit - 1); count >= 0; count--) {
    const result = parts.slice(0, count).join("").trimEnd() + ELLIPSIS;
    if (measure(result) <= width) return result;
  }
  return "";
}

/** @param {string} title @param {number} width @param {(text: string) => number} measure */
export function wrapTitle(title, width, measure) {
  const clean = title.replace(/\s+/gu, " ").trim();
  if (measure(clean) <= width) return [clean];
  const parts = characters(clean);
  let split = 0;
  while (split < parts.length && measure(parts.slice(0, split + 1).join("")) <= width) split++;
  const lastSpace = parts.lastIndexOf(" ", split);
  if (lastSpace > 0) split = lastSpace;
  if (split === 0) return [truncateName(clean, Infinity, width, measure)];
  return [parts.slice(0, split).join(""), truncateName(parts.slice(split).join(""), Infinity, width, measure)];
}

/** @param {number} memberCount Count after applying the 12-Member card limit. */
export function receiptCardLayout(memberCount) {
  const bodyTop = 304;
  const bodyBottom = 1168;
  const footerTop = 1192;
  const dense = memberCount > 6;
  const rowGap = dense ? 8 : 12;
  const rowHeight = Math.min(dense ? 108 : 144, Math.floor((bodyBottom - bodyTop + rowGap) / Math.max(1, memberCount)));
  const used = memberCount * rowHeight - rowGap;
  const start = bodyTop + Math.floor((bodyBottom - bodyTop - used) / 2);
  return {
    width: WIDTH, height: HEIGHT, bodyTop, footerTop, rowHeight, rowGap,
    nameSize: dense ? 30 : 38, statSize: dense ? 26 : 32,
    barHeight: dense ? 8 : 12,
    rows: Array.from({ length: memberCount }, (_, index) => start + index * rowHeight),
  };
}

function drawCard(canvas, data, labels, palette) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D unavailable");
  const { width, height, footerTop, rows, rowHeight, rowGap, nameSize, statSize, barHeight } = receiptCardLayout(data.members.length);
  ctx.direction = "ltr";
  ctx.textBaseline = "middle";
  const font = (size, weight) => { ctx.font = `${weight} ${size}px "Plus Jakarta Sans", system-ui, sans-serif`; };
  const measure = (text) => ctx.measureText(text).width;
  function box(color, x, y, w, h, radius) {
    ctx.fillStyle = color;
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, radius);
    else ctx.rect(x, y, w, h);
    ctx.fill();
  }

  ctx.fillStyle = "#F2F4F7";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#0F1D3A";
  ctx.fillRect(0, 0, width, 282);
  ctx.fillStyle = "#1D4ED8";
  ctx.fillRect(0, 0, width, 10);

  font(25, 700);
  const badge = truncateName(labels.badge, Infinity, CONTENT_WIDTH - 58, measure);
  box("rgba(255, 255, 255, 0.14)", MARGIN, 48, measure(badge) + 56, 48, 24);
  box("#60A5FA", MARGIN + 18, 66, 12, 12, 6);
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText(badge, MARGIN + 40, 72);

  font(62, 700);
  ctx.fillStyle = "#FFFFFF";
  wrapTitle(data.title, CONTENT_WIDTH, measure).forEach((line, index) => {
    ctx.fillText(line, MARGIN, 152 + index * 72);
  });

  const innerLeft = MARGIN + 24;
  const innerRight = WIDTH - innerLeft;
  const trackWidth = innerRight - innerLeft;
  const panelHeight = rowHeight - rowGap;
  data.members.forEach((member, index) => {
    const y = rows[index];
    const labelY = y + (panelHeight - barHeight - 10) / 2;
    const barY = labelY + (nameSize + barHeight) / 2 + 4;
    const color = palette[index];
    box("#D8DEE9", MARGIN, y, CONTENT_WIDTH, panelHeight, 12);
    box("#FFFFFF", MARGIN + 1, y + 1, CONTENT_WIDTH - 2, panelHeight - 2, 11);
    font(statSize, 600);
    const stats = truncateName(labels.members[index], Infinity, 340, measure);
    const nameX = innerLeft + 26;
    const nameWidth = innerRight - nameX - measure(stats) - 24;
    ctx.fillStyle = "#52607A";
    ctx.textAlign = "right";
    ctx.fillText(stats, innerRight, labelY);
    font(nameSize, 700);
    ctx.fillStyle = "#0F1D3A";
    ctx.textAlign = "left";
    ctx.fillText(truncateName(member.displayName, 30, nameWidth, measure), nameX, labelY);
    box(color, innerLeft, labelY - 7, 14, 14, 4);
    box("#E8ECF2", innerLeft, barY, trackWidth, barHeight, barHeight / 2);
    if (member.sharePercent > 0) box(color, innerLeft, barY, trackWidth * member.sharePercent / 100, barHeight, barHeight / 2);
  });

  ctx.save();
  ctx.strokeStyle = "#CBD5E1";
  ctx.lineWidth = 3;
  ctx.setLineDash([12, 10]);
  ctx.beginPath();
  ctx.moveTo(MARGIN, footerTop - 10);
  ctx.lineTo(width - MARGIN, footerTop - 10);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = "#0F1D3A";
  ctx.fillRect(0, footerTop, width, height - footerTop);
  ctx.fillStyle = "#1D4ED8";
  ctx.fillRect(0, footerTop, width, 4);
  font(33, 700);
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText(truncateName(data.tagline, Infinity, CONTENT_WIDTH, measure), MARGIN, footerTop + 56);
  font(26, 600);
  ctx.fillStyle = "#93C5FD";
  ctx.fillText(truncateName(data.host, Infinity, CONTENT_WIDTH, measure), MARGIN, footerTop + 104);
}

function setupReceiptCard(dialog) {
  const open = document.querySelector("[data-open-receipt-card]");
  const feedback = document.querySelector("[data-receipt-card-feedback]");
  const canvas = dialog.querySelector("canvas");
  const download = dialog.querySelector("[data-download-receipt-card]");
  const share = dialog.querySelector("[data-share-receipt-card]");
  const cancel = dialog.querySelector("[data-close-receipt-card]");
  let shareData;
  let sharing = false;

  if (typeof dialog.showModal !== "function" || typeof canvas.toBlob !== "function") return;
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => open.focus());
  open.addEventListener("click", async () => {
    open.disabled = true;
    feedback.textContent = "";
    try {
      if (!download.hasAttribute("href")) {
        const data = JSON.parse(dialog.dataset.receiptCard);
        const labels = JSON.parse(dialog.dataset.receiptCardLabels);
        const colors = getComputedStyle(dialog);
        const palette = data.members.map(({ colorIndex }) => colors.getPropertyValue(`--member-color-${colorIndex}`).trim());
        drawCard(canvas, data, labels, palette);
        const png = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
        if (!png) throw new Error("PNG generation failed");
        // Keep one PNG and object URL for this page's lifetime, including repeated downloads.
        download.href = URL.createObjectURL(png);
        if (typeof File === "function" && typeof navigator.share === "function" && typeof navigator.canShare === "function") {
          try {
            const file = new File([png], download.download, { type: "image/png" });
            if (navigator.canShare({ files: [file] })) {
              shareData = { files: [file], title: data.title };
              share.hidden = false;
            }
          } catch {
            // File sharing is optional; the PNG download is already ready.
          }
        }
      }
      open.disabled = false;
      dialog.showModal();
    } catch {
      feedback.textContent = dialog.dataset.receiptCardError;
    } finally {
      open.disabled = false;
    }
  });
  share.addEventListener("click", async () => {
    if (!shareData || sharing) return;
    sharing = true;
    try {
      await navigator.share(shareData);
      dialog.close();
    } catch (error) {
      if (error?.name !== "AbortError") download.click();
    } finally {
      sharing = false;
    }
  });
  open.disabled = false;
}

// The pure layout helpers are also imported by src/receipt-card.ts for tests.
if (typeof document !== "undefined") {
  const dialog = document.querySelector("dialog[data-receipt-card]");
  if (dialog) setupReceiptCard(dialog);
}
