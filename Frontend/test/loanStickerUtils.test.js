import assert from "node:assert/strict";
import test from "node:test";
import {
  formatStickerDate,
  getStickerLayout,
  getUniqueStickerLoans,
  paginateStickerLoans
} from "../src/Admin/Loanmanagements/loanStickerUtils.js";

test("deduplicates loan records using their database ID", () => {
  const first = { id: 8, loan_number: "LN-008" };
  const duplicate = { id: "8", loan_number: "duplicate" };

  assert.deepEqual(getUniqueStickerLoans([first, duplicate, { id: 9 }]), [first, { id: 9 }]);
});

test("calculates A4 sticker capacity and splits stickers into printable pages", () => {
  const layout = getStickerLayout(70, 45, "a4");
  assert.equal(layout.valid, true);
  assert.equal(layout.capacity, 12);
  assert.equal(paginateStickerLoans(Array.from({ length: 13 }, (_, id) => ({ id })), layout.capacity).length, 2);
  assert.equal(getStickerLayout(70, 20, "a4").capacity, 26);
});

test("uses one sticker per thermal page and rejects stickers that cannot fit A4", () => {
  assert.equal(getStickerLayout(70, 45, "thermal").capacity, 1);
  assert.equal(getStickerLayout(205, 45, "a4").valid, false);
  assert.deepEqual(paginateStickerLoans([{ id: 1 }], 0), []);
});

test("formats a stored ISO loan date without shifting its calendar day", () => {
  assert.equal(formatStickerDate("2026-12-03T00:00:00.000Z"), "3 Dec 2026");
});
