const assert = require("node:assert/strict");
const test = require("node:test");
const { parseOrders } = require("../src/modules/tackOrderModule");

const orderRow = {
  id: 2,
  customer: JSON.stringify({ name: "A Customer" }),
  items: JSON.stringify([{ product_id: 4 }]),
  gst_included: 0
};

test("parses a single take order as an object, not an array", () => {
  const order = parseOrders([orderRow], 2);
  assert.equal(Array.isArray(order), false);
  assert.equal(order.id, 2);
  assert.deepEqual(order.customer, { name: "A Customer" });
  assert.deepEqual(order.items, [{ product_id: 4 }]);
});

test("keeps list responses as arrays and missing details as null", () => {
  assert.deepEqual(parseOrders([orderRow]), [{
    ...orderRow,
    customer: { name: "A Customer" },
    items: [{ product_id: 4 }],
    gst_included: false
  }]);
  assert.deepEqual(parseOrders([]), []);
  assert.equal(parseOrders([], 99), null);
});
