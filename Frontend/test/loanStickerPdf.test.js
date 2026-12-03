import assert from "node:assert/strict";
import test from "node:test";
import { createLoanStickerPdf } from "../src/Admin/Loanmanagements/loanStickerPdf.js";
import { getStickerLayout } from "../src/Admin/Loanmanagements/loanStickerUtils.js";

function createLoans(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    loan_number: `LN-${index + 1}`,
    customer_name: `Customer ${index + 1}`,
    customer_mobile: "1234567890",
    loan_date: "2026-12-03",
    maturity_date: "2027-12-03"
  }));
}

test("generates A4 sticker PDFs across multiple pages", () => {
  const width = 70;
  const height = 20;
  const pdf = createLoanStickerPdf({
    loans: createLoans(27),
    shopName: "Sri Golds",
    width,
    height,
    mode: "a4",
    layout: getStickerLayout(width, height, "a4")
  });

  assert.equal(pdf.getNumberOfPages(), 2);
  assert.ok(pdf.output("arraybuffer").byteLength > 1000);
});

test("generates one custom-size thermal PDF page per selected loan", () => {
  const width = 60;
  const height = 22;
  const pdf = createLoanStickerPdf({
    loans: createLoans(3),
    shopName: "Sri Golds",
    width,
    height,
    mode: "thermal",
    layout: getStickerLayout(width, height, "thermal")
  });

  assert.equal(pdf.getNumberOfPages(), 3);
  assert.equal(pdf.internal.pageSize.getWidth(), width);
  assert.equal(pdf.internal.pageSize.getHeight(), height);
});
