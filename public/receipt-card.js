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
  const font = (size, weight, kind = "body") => {
    const family = kind === "hand"
      ? '"Kalam", "Segoe Print", cursive'
      : kind === "mono"
        ? '"Atkinson Hyperlegible Mono", ui-monospace, monospace'
        : '"Atkinson Hyperlegible Next", system-ui, sans-serif';
    ctx.font = `${weight} ${size}px ${family}`;
  };
  const measure = (text) => ctx.measureText(text).width;
  function box(color, x, y, w, h, radius) {
    ctx.fillStyle = color;
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, radius);
    else ctx.rect(x, y, w, h);
    ctx.fill();
  }

  // Ruled notebook sheet with red margin line.
  ctx.fillStyle = "#fffdf6";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "#d3e3ef";
  ctx.lineWidth = 2;
  for (let y = 328; y < footerTop - 16; y += 46) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  ctx.strokeStyle = "#e4626a";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(42, 282);
  ctx.lineTo(42, footerTop);
  ctx.stroke();

  // Woven teal book cover header band.
  ctx.fillStyle = "#0e4a4c";
  ctx.fillRect(0, 0, width, 282);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, width, 282);
  ctx.clip();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.045)";
  ctx.lineWidth = 3;
  for (let i = -282; i < width + 282; i += 12) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 282, 282);
    ctx.stroke();
  }
  ctx.restore();
  ctx.fillStyle = "#093638";
  ctx.fillRect(0, 282, width, 10);

  // Stuck-on tilted cream label badge.
  font(25, 700, "hand");
  const badge = truncateName(labels.badge, Infinity, CONTENT_WIDTH - 58, measure);
  const badgeW = measure(badge) + 54;
  ctx.save();
  ctx.translate(MARGIN, 44);
  ctx.rotate(-0.025);
  box("rgba(0, 0, 0, 0.28)", 3, 5, badgeW, 50, 10);
  box("#fffdf6", 0, 0, badgeW, 50, 10);
  ctx.strokeStyle = "#0e4a4c";
  ctx.lineWidth = 3;
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") ctx.roundRect(5, 5, badgeW - 10, 40, 7);
  else ctx.rect(5, 5, badgeW - 10, 40);
  ctx.stroke();
  box("#ffcf33", 18, 19, 12, 12, 6);
  ctx.fillStyle = "#1f2b2e";
  ctx.fillText(badge, 38, 27);
  ctx.restore();

  font(62, 700, "hand");
  ctx.fillStyle = "#f4f0e2";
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
    box("#1f2b2e", MARGIN + 3, y + 4, CONTENT_WIDTH, panelHeight, 14);
    box("#1f2b2e", MARGIN, y, CONTENT_WIDTH, panelHeight, 14);
    box("#fffdf6", MARGIN + 2.5, y + 2.5, CONTENT_WIDTH - 5, panelHeight - 5, 11.5);
    font(statSize, 700, "mono");
    const stats = truncateName(labels.members[index], Infinity, 340, measure);
    const nameX = innerLeft + 26;
    const nameWidth = innerRight - nameX - measure(stats) - 24;
    ctx.fillStyle = "#4e5c5c";
    ctx.textAlign = "right";
    ctx.fillText(stats, innerRight, labelY);
    font(nameSize, 700, "body");
    ctx.fillStyle = "#1f2b2e";
    ctx.textAlign = "left";
    ctx.fillText(truncateName(member.displayName, 30, nameWidth, measure), nameX, labelY);
    box(color, innerLeft, labelY - 7, 15, 15, 4);
    box("#e8e1cf", innerLeft, barY, trackWidth, barHeight, barHeight / 2);
    if (member.sharePercent > 0) box(color, innerLeft, barY, trackWidth * member.sharePercent / 100, barHeight, barHeight / 2);
  });

  ctx.save();
  ctx.strokeStyle = "#5f6c6b";
  ctx.lineWidth = 3;
  ctx.setLineDash([12, 10]);
  ctx.beginPath();
  ctx.moveTo(MARGIN, footerTop - 10);
  ctx.lineTo(width - MARGIN, footerTop - 10);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = "#0e4a4c";
  ctx.fillRect(0, footerTop, width, height - footerTop);
  ctx.fillStyle = "#093638";
  ctx.fillRect(0, footerTop, width, 6);
  ctx.save();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.24)";
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 8]);
  ctx.beginPath();
  ctx.moveTo(0, footerTop + 16);
  ctx.lineTo(width, footerTop + 16);
  ctx.stroke();
  ctx.restore();
  font(33, 700, "hand");
  ctx.fillStyle = "#f4f0e2";
  ctx.fillText(truncateName(data.tagline, Infinity, CONTENT_WIDTH, measure), MARGIN, footerTop + 60);
  font(24, 700, "mono");
  ctx.fillStyle = "#ffcf33";
  ctx.fillText(truncateName(data.host, Infinity, CONTENT_WIDTH, measure), MARGIN, footerTop + 108);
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
        if (document.fonts?.load) {
          // Canvas text uses whatever font is ready, so wait for both web fonts first.
          await Promise.all([
            document.fonts.load('700 62px "Shantell Sans"'),
            document.fonts.load('600 26px "Atkinson Hyperlegible Next"'),
          ]).catch(() => {});
        }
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
