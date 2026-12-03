const inrCurrencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0
});

const inrCompactCurrencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  notation: "compact",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0
});

const inrAmountFormatter = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

function numericValue(value) {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function roundCurrency(value) {
  const number = numericValue(value);
  if (number == null) return null;
  return Math.sign(number) * Math.round(Math.abs(number) + Number.EPSILON);
}

export function formatCurrency(value) {
  const number = numericValue(value);
  return number == null ? "—" : inrCurrencyFormatter.format(roundCurrency(number));
}

export function formatCurrencyRounded(value) {
  return formatCurrency(value);
}

export function formatCompactCurrency(value) {
  const number = numericValue(value);
  return number == null ? "—" : inrCompactCurrencyFormatter.format(roundCurrency(number));
}

export function formatAmount(value) {
  const number = numericValue(value);
  return number == null ? "—" : inrAmountFormatter.format(number);
}
