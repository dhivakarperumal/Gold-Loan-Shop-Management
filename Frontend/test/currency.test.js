import assert from "node:assert/strict";
import test from "node:test";
import { formatAmount, formatCompactCurrency, formatCurrency, roundCurrency } from "../src/utils/currency.js";

test("formats INR values as grouped whole rupees", () => {
  assert.equal(formatCurrency(35), "₹35");
  assert.equal(formatCurrency(1234.5), "₹1,235");
  assert.equal(formatCurrency(1234.49), "₹1,234");
  assert.match(formatCurrency(1234.56), /1,234\.56$/);
  assert.equal(formatCurrency(1234567), "₹12,34,567");
  assert.equal(formatCurrency(0), "₹0");
});

test("formats plain amounts with exactly two decimal places", () => {
  assert.equal(formatAmount(35), "35.00");
  assert.equal(formatAmount(1234.5), "1,234.50");
});

test("formats dashboard currency compactly without decimal digits", () => {
  assert.equal(formatCompactCurrency(1000), "₹1K");
  assert.equal(formatCompactCurrency(1234), "₹1K");
  assert.equal(formatCompactCurrency(3948490), "₹39L");
});

test("rounds positive and negative money symmetrically to whole rupees", () => {
  assert.equal(roundCurrency(12.5), 13);
  assert.equal(roundCurrency(-12.5), -13);
});

test("shows a placeholder for missing or invalid amounts", () => {
  assert.equal(formatCurrency(null), "—");
  assert.equal(formatCurrency("invalid"), "—");
  assert.equal(formatAmount(undefined), "—");
  assert.equal(formatCompactCurrency(null), "—");
});
