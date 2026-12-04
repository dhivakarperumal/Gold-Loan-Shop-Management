import assert from "node:assert/strict";
import test from "node:test";
import { calculatePriceForNetWeight } from "../src/utils/productPricing.js";

const product = {
  gold_rate_per_gram: 8000,
  making_charge_type: "Fixed Amount",
  making_charge: 1000,
  wastage_type: "Percentage",
  wastage: 2,
  stone_charges: 500,
  other_charges: 100,
  gst_rate: 3,
  price_includes_gst: false,
  offer_type: "None",
  offer: 0,
  fixed_discount_amount: 0
};

test("recalculates the final selling price using the product pricing rules", () => {
  assert.deepEqual(calculatePriceForNetWeight(product, 10), { price: 85696, error: "" });
});

test("applies percentage offers to the recalculated price", () => {
  assert.equal(calculatePriceForNetWeight({ ...product, offer_type: "Percentage", offer: 20 }, 10).price, 68557);
});

test("rejects invalid weights and missing rate snapshots", () => {
  assert.match(calculatePriceForNetWeight(product, 0).error, /valid net weight/);
  assert.match(calculatePriceForNetWeight({ ...product, gold_rate_per_gram: null }, 10).error, /saved gold rate/);
});

test("rejects a net weight greater than the product gross weight", () => {
  const result = calculatePriceForNetWeight({ ...product, gross_weight: 9 }, 10);
  assert.equal(result.price, null);
  assert.match(result.error, /cannot exceed.*gross weight/i);
});
