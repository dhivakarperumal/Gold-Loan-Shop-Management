import assert from "node:assert/strict";
import test from "node:test";
import { formatAmount, formatCompactCurrency, formatCurrency } from "../src/utils/currency.js";

test("formats INR values with grouping and exactly two decimal places", () => {
  assert.match(formatCurrency(35), /35\.00$/);
  assert.match(formatCurrency(1234.5), /1,234\.50$/);
  assert.match(formatCurrency(1234.56), /1,234\.56$/);
  assert.match(formatCurrency(0), /0\.00$/);
});

test("formats plain amounts with exactly two decimal places", () => {
  assert.equal(formatAmount(35), "35.00");
  assert.equal(formatAmount(1234.5), "1,234.50");
});

test("formats dashboard currency compactly without unnecessary decimals", () => {
  assert.equal(formatCompactCurrency(1000), "₹1K");
  assert.equal(formatCompactCurrency(1234), "₹1.23K");
  assert.equal(formatCompactCurrency(3948490), "₹39.5L");
});

test("shows a placeholder for missing or invalid amounts", () => {
  assert.equal(formatCurrency(null), "—");
  assert.equal(formatCurrency("invalid"), "—");
  assert.equal(formatAmount(undefined), "—");
  assert.equal(formatCompactCurrency(null), "—");
});
