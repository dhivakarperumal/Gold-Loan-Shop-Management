export function getUniqueStickerLoans(loans) {
  const uniqueLoans = new Map();
  for (const loan of loans) {
    if (loan?.id == null) continue;
    const key = String(loan.id);
    if (!uniqueLoans.has(key)) uniqueLoans.set(key, loan);
  }
  return [...uniqueLoans.values()];
}

export function getStickerLayout(width, height, mode) {
  const stickerWidth = Number(width);
  const stickerHeight = Number(height);
  if (!Number.isFinite(stickerWidth) || !Number.isFinite(stickerHeight)
    || stickerWidth <= 0 || stickerHeight <= 0) {
    return { valid: false, columns: 0, rows: 0, capacity: 0, margin: 0, gap: 0 };
  }

  if (mode === "thermal") {
    return { valid: true, columns: 1, rows: 1, capacity: 1, margin: 0, gap: 0 };
  }

  const margin = 5;
  const gap = 2;
  const columns = Math.floor((210 - margin * 2 + gap) / (stickerWidth + gap));
  const rows = Math.floor((297 - margin * 2 + gap) / (stickerHeight + gap));
  const valid = columns > 0 && rows > 0;
  return {
    valid,
    columns,
    rows,
    capacity: valid ? columns * rows : 0,
    margin,
    gap
  };
}

export function paginateStickerLoans(loans, pageCapacity) {
  if (!Number.isInteger(pageCapacity) || pageCapacity < 1) return [];
  const pages = [];
  for (let index = 0; index < loans.length; index += pageCapacity) {
    pages.push(loans.slice(index, index + pageCapacity));
  }
  return pages;
}

export function formatStickerDate(value) {
  if (!value) return "—";
  const text = String(value);
  const date = /^\d{4}-\d{2}-\d{2}/.test(text)
    ? new Date(`${text.slice(0, 10)}T00:00:00`)
    : new Date(value);
  return Number.isNaN(date.valueOf()) ? "—" : date.toLocaleDateString("en-IN", { dateStyle: "medium" });
}

export function formatStickerAmount(value) {
  if (value == null || value === "") return "—";
  const amount = Number(value);
  return Number.isFinite(amount)
    ? `₹${amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : "—";
}
