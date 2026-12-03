import assert from "node:assert/strict";
import test from "node:test";
import { getLoanCustomerSummary } from "../src/Admin/Loanmanagements/loanCustomerSummary.js";

test("summarizes loan principal, recorded repayments, balances, and released loans", () => {
  const summary = getLoanCustomerSummary([
    {
      principal_amount: "1000.00",
      amount_paid: "450.25",
      outstanding_principal: "700.00",
      loan_status: "Active",
      release_status: "Not Ready"
    },
    {
      principal_amount: "500.00",
      amount_paid: "550.00",
      outstanding_principal: "0.00",
      loan_status: "Completed",
      release_status: "Released"
    }
  ]);

  assert.deepEqual(summary, {
    totalLoanCents: 150000,
    amountPaidCents: 100025,
    pendingAmountCents: 70000,
    completedLoans: 1
  });
});

test("uses original principal when outstanding principal is unavailable", () => {
  const summary = getLoanCustomerSummary([
    { principal_amount: "125.50", loan_status: "Active" }
  ]);

  assert.equal(summary.pendingAmountCents, 12550);
  assert.equal(summary.completedLoans, 0);
});
