import assert from "node:assert/strict";
import test from "node:test";
import { getBillingOrdersForCustomer } from "../src/Admin/Loanmanagements/loanCustomerBilling.js";

test("includes take-order invoices in a customer's billing history", () => {
  const invoice = { id: 26, user_id: 11, tack_order_id: 4, customers: [] };

  assert.deepEqual(
    getBillingOrdersForCustomer([invoice], { user_id: 11, mobile: "8741259333" }),
    [invoice]
  );
});

test("matches legacy invoices by normalized phone and excludes unrelated invoices", () => {
  const matchingInvoice = {
    id: 2,
    user_id: null,
    customers: JSON.stringify([{ phone: "87412-59333" }])
  };
  const unrelatedInvoice = {
    id: 3,
    user_id: 15,
    customers: [{ phone: "9999999999" }]
  };

  assert.deepEqual(
    getBillingOrdersForCustomer(
      [matchingInvoice, unrelatedInvoice],
      { user_id: 11, mobile: "8741259333" }
    ),
    [matchingInvoice]
  );
});
