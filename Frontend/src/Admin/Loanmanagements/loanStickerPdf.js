import { jsPDF } from "jspdf";
import { formatStickerDate, paginateStickerLoans } from "./loanStickerUtils.js";

function loanLabel(loan) {
  return loan.loan_number || `LOAN-${loan.id}`;
}

function addSticker(pdf, loan, shopName, x, y, width, height) {
  const textScale = Math.min(width / 70, height / 20);
  const verticalScale = height / 20;
  const textWidth = Math.max(8, width - 4 * textScale);
  const textX = x + 2 * textScale;
  const line = (text, offset, size, color = [20, 20, 20], bold = false) => {
    pdf.setFont("helvetica", bold ? "bold" : "normal");
    pdf.setFontSize(Math.max(4, size * textScale));
    pdf.setTextColor(...color);
    pdf.text(String(text), textX, y + offset * verticalScale, { maxWidth: textWidth });
  };

  pdf.setDrawColor(6, 74, 65);
  pdf.setLineWidth(0.25 * textScale);
  pdf.roundedRect(x, y, width, height, 1 * textScale, 1 * textScale);
  line(shopName, 3.3, 7, [6, 74, 65], true);
  line(loan.customer_name || "Customer name unavailable", 7.2, 8, [15, 23, 42], true);
  line(`Loan ${loanLabel(loan)}`, 10.8, 7, [6, 74, 65], true);
  line(`Mobile: ${loan.customer_mobile || "—"}`, 14.5, 5.7);
  line(`Date: ${formatStickerDate(loan.loan_date)}    Due: ${formatStickerDate(loan.maturity_date)}`, 17.5, 5.7);
}

export function createLoanStickerPdf({ loans, shopName, width, height, mode, layout }) {
  if (!Array.isArray(loans) || loans.length === 0) {
    throw new Error("Select at least one loan to download.");
  }
  if (!layout?.valid || !Number.isFinite(width) || !Number.isFinite(height)) {
    throw new Error("The selected sticker size does not fit the chosen paper.");
  }

  const pages = paginateStickerLoans(loans, layout.capacity);
  const orientation = mode === "a4" || width <= height ? "portrait" : "landscape";
  const format = mode === "a4" ? "a4" : [width, height];
  const pdf = new jsPDF({ orientation, unit: "mm", format });
  pdf.setProperties({ title: "Loan Identification Stickers", subject: shopName });

  for (let pageIndex = 0; pageIndex < pages.length; pageIndex += 1) {
    if (pageIndex > 0) pdf.addPage(format, orientation);
    const page = pages[pageIndex];
    for (let stickerIndex = 0; stickerIndex < page.length; stickerIndex += 1) {
      const loan = page[stickerIndex];
      const x = mode === "a4"
        ? layout.margin + (stickerIndex % layout.columns) * (width + layout.gap)
        : 0;
      const y = mode === "a4"
        ? layout.margin + Math.floor(stickerIndex / layout.columns) * (height + layout.gap)
        : 0;
      addSticker(pdf, loan, shopName, x, y, width, height);
    }
  }

  return pdf;
}
