const assert = require("node:assert/strict");
const test = require("node:test");
const { calculateTackOrderTotals, normalizeTackOrder } = require("../src/services/tackOrder");

const validPayload = {
  customer: { name: "A Customer", phone: "9876543210" },
  items: [{ product_id: "4", quantity: 2, variant_color: "Gold", net_gold_weight: "1.25" }],
  gst_included: true,
  gst_rate: 3,
  discount_type: "Percent",
  discount_value: 10,
  advance_amount: 100
};

test("normalizes take order customer, product and pricing inputs", () => {
  const result = normalizeTackOrder(validPayload);
  assert.equal(result.error, undefined);
  assert.deepEqual(result.value.items[0], {
    product_id: 4,
    quantity: 2,
    variant_color: "Gold",
    variant_size: "",
    net_gold_weight: 1.25
  });
  assert.equal(result.value.customer_id, null);
});

test("rejects invalid quantities, weights, discounts, and email addresses", () => {
  assert.match(normalizeTackOrder({
    ...validPayload,
    items: [{ product_id: 4, quantity: 10001 }]
  }).error, /quantity/);
  assert.match(normalizeTackOrder({
    ...validPayload,
    items: [{ product_id: 4, quantity: 1, net_gold_weight: 1.2345 }]
  }).error, /3 decimal places/);
  assert.match(normalizeTackOrder({ ...validPayload, discount_value: 101 }).error, /cannot exceed 100/);
  assert.match(normalizeTackOrder({
    ...validPayload,
    customer: { name: "A Customer", phone: "123", email: "not-an-email" }
  }).error, /email is invalid/);
});

test("calculates GST, capped discounts, advances and payment status", () => {
  const totals = calculateTackOrderTotals([
    { total_price: 1000 },
    { total_price: 500 }
  ], {
    gst_included: true,
    gst_rate: 3,
    discount_type: "Percent",
    discount_value: 10,
    advance_amount: 100
  });
  assert.deepEqual(totals.value, {
    sub_total: 1500,
    gst_amount: 45,
    discount_amount: 150,
    total_amount: 1395,
    paid_amount: 100,
    balance_due: 1295,
    payment_status: "Partial"
  });
});

test("rejects an advance larger than the calculated order total", () => {
  const result = calculateTackOrderTotals([{ total_price: 10 }], {
    gst_included: false,
    gst_rate: 0,
    discount_type: "Fixed",
    discount_value: 0,
    advance_amount: 11
  });
  assert.match(result.error, /cannot exceed/);
});

test("rejects order totals outside the supported amount range", () => {
  const result = calculateTackOrderTotals([{ total_price: 10000000000 }], {
    gst_included: false,
    gst_rate: 0,
    discount_type: "Fixed",
    discount_value: 0,
    advance_amount: 0
  });
  assert.equal(result.code, "INVALID_TOTAL");
});
