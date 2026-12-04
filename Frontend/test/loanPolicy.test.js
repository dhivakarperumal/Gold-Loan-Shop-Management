import assert from "node:assert/strict";
import test from "node:test";
import { isLoanOverdue } from "../src/Admin/Loanmanagements/loanPolicy.js";

test("marks active and suspended loans overdue only after maturity plus grace period", () => {
  const today = new Date(2026, 11, 4);

  assert.equal(isLoanOverdue({
    loan_status: "Active",
    maturity_date: "2026-12-01",
    grace_period_days: 2,
    outstanding_principal: 100
  }, today), true);

  assert.equal(isLoanOverdue({
    loan_status: "Suspended",
    maturity_date: "2026-12-02",
    grace_period_days: 2,
    outstanding_principal: 100
  }, today), false);
});

test("does not mark completed, released, or zero-balance loans overdue", () => {
  const today = new Date(2026, 11, 4);
  const pastDue = { maturity_date: "2026-11-01", outstanding_principal: 100 };

  assert.equal(isLoanOverdue({ ...pastDue, loan_status: "Completed" }, today), false);
  assert.equal(isLoanOverdue({ ...pastDue, loan_status: "Active", release_status: "Released" }, today), false);
  assert.equal(isLoanOverdue({ ...pastDue, loan_status: "Active", outstanding_principal: 0 }, today), false);
});
