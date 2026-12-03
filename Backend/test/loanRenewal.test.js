const assert = require('node:assert/strict');
const test = require('node:test');
const { postLoanRenewal } = require('../src/controllers/loanController');
const {
  allocateRenewalPayment,
  isLoanReviewDue,
  makeRenewalPreview
} = require('../src/modules/loanModule');

test('requires both maturity and the 15-month date before review is due', () => {
  const loan = {
    loan_date: '2025-01-31',
    maturity_date: '2025-12-31',
    loan_status: 'Active',
    release_status: 'Not Ready',
    outstanding_principal: '50000.00',
    principal_amount: '50000.00'
  };

  assert.equal(isLoanReviewDue(loan, '2026-04-29'), false);
  assert.equal(isLoanReviewDue(loan, '2026-04-30'), true);
  assert.equal(isLoanReviewDue({ ...loan, maturity_date: '2026-04-30' }, '2026-04-30'), false);
});

test('keeps a suspended unpaid loan in the 15-month manual review workflow', () => {
  const loan = {
    loan_date: '2025-01-31',
    maturity_date: '2025-12-31',
    loan_status: 'Suspended',
    release_status: 'Not Ready',
    outstanding_principal: '50000.00',
    principal_amount: '50000.00'
  };

  assert.equal(isLoanReviewDue(loan, '2026-05-01'), true);
});

test('calculates eleven monthly interest periods and the next eleven-month maturity', () => {
  const loan = {
    principal_amount: '50000.00',
    outstanding_principal: '50000.00',
    interest_calculation_start_date: '2025-10-19',
    maturity_date: '2026-09-19',
    interest_type: 'simple',
    interest_rate: '2.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0
  };

  const preview = makeRenewalPreview(loan, '2026-09-19');

  assert.equal(preview.accrued_interest, 11000);
  assert.equal(preview.total_due, 61000);
  assert.equal(preview.next_maturity_date, '2027-08-19');
});

test('applies the saved late-payment rate only after maturity and reports it separately', () => {
  const loan = {
    principal_amount: '50000.00',
    outstanding_principal: '50000.00',
    interest_calculation_start_date: '2025-10-19',
    maturity_date: '2026-09-19',
    interest_type: 'simple',
    interest_rate: '2.0000',
    late_payment_interest_rate: '3.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0
  };

  const preview = makeRenewalPreview(loan, '2026-10-19');

  assert.equal(preview.regular_interest, 11000);
  assert.equal(preview.late_payment_fee, 1500);
  assert.equal(preview.accrued_interest, 12500);
  assert.equal(preview.minimum_payment, 12500);
  assert.equal(preview.total_due, 62500);
});

test('does not apply late-payment fee on or before maturity', () => {
  const loan = {
    principal_amount: '50000.00',
    outstanding_principal: '50000.00',
    interest_calculation_start_date: '2025-10-19',
    maturity_date: '2026-09-19',
    interest_type: 'simple',
    interest_rate: '2.0000',
    late_payment_interest_rate: '3.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0
  };

  const preview = makeRenewalPreview(loan, '2026-09-19');

  assert.equal(preview.late_payment_fee, 0);
});

test('allocates payment to accrued interest first and reduces principal with the remainder', () => {
  const allocation = allocateRenewalPayment({
    accrued_interest: 11000,
    current_principal: 50000
  }, 41000);

  assert.deepEqual(allocation, {
    paymentAmount: 41000,
    interestPaid: 11000,
    principalPaid: 30000,
    principalAfter: 20000
  });
});

test('allows renewal at the interest-and-fee minimum and fully settles at total due', () => {
  const preview = {
    current_principal: 134100,
    accrued_interest: 32095,
    minimum_payment: 32095,
    total_due: 166195
  };

  assert.deepEqual(allocateRenewalPayment(preview, preview.minimum_payment), {
    paymentAmount: 32095,
    interestPaid: 32095,
    principalPaid: 0,
    principalAfter: 134100
  });
  assert.deepEqual(allocateRenewalPayment(preview, preview.total_due), {
    paymentAmount: 166195,
    interestPaid: 32095,
    principalPaid: 134100,
    principalAfter: 0
  });
});

test('rounds a legacy fractional balance so the displayed whole-rupee payoff is accepted', () => {
  const loan = {
    principal_amount: '65.99',
    outstanding_principal: '65.99',
    interest_calculation_start_date: '2026-12-03',
    maturity_date: '2027-01-03',
    interest_type: 'simple',
    interest_rate: '0.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0
  };
  const preview = makeRenewalPreview(loan, '2026-12-03');

  assert.equal(preview.current_principal, 66);
  assert.equal(preview.total_due, 66);
  assert.deepEqual(allocateRenewalPayment(preview, 66), {
    paymentAmount: 66,
    interestPaid: 0,
    principalPaid: 66,
    principalAfter: 0
  });
});

test('accepts and fully settles the displayed rounded total when the stored due has paise', () => {
  const loan = {
    principal_amount: '135699.55',
    outstanding_principal: '135699.55',
    interest_calculation_start_date: '2026-11-03',
    maturity_date: '2027-01-03',
    interest_type: 'fixed',
    fixed_interest_amount: '27228.00',
    interest_rate: '0.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0
  };
  const preview = makeRenewalPreview(loan, '2026-12-03');

  assert.equal(Number(loan.outstanding_principal) + Number(loan.fixed_interest_amount), 162927.55);
  assert.equal(preview.current_principal + preview.accrued_interest, 162928);
  assert.equal(preview.total_due, 162928);
  assert.deepEqual(allocateRenewalPayment(preview, 162928), {
    paymentAmount: 162928,
    interestPaid: 27228,
    principalPaid: 135700,
    principalAfter: 0
  });
});

test('allows accrued interest to be paid when a legacy sub-rupee principal rounds to zero', () => {
  const loan = {
    principal_amount: '0.49',
    outstanding_principal: '0.49',
    interest_calculation_start_date: '2026-11-03',
    maturity_date: '2027-12-03',
    interest_type: 'fixed',
    fixed_interest_amount: '10.00',
    interest_rate: '0.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0
  };
  const preview = makeRenewalPreview(loan, '2026-12-03');

  assert.equal(preview.current_principal, 0);
  assert.equal(preview.accrued_interest, 10);
  assert.equal(preview.total_due, 10);
  assert.deepEqual(allocateRenewalPayment(preview, 10), {
    paymentAmount: 10,
    interestPaid: 10,
    principalPaid: 0,
    principalAfter: 0
  });
});

test('does not charge minimum interest for a period with no elapsed time', () => {
  const loan = {
    principal_amount: '50000.00',
    outstanding_principal: '50000.00',
    interest_calculation_start_date: '2026-09-19',
    interest_type: 'simple',
    interest_rate: '2.0000',
    interest_frequency: 'monthly',
    minimum_interest_amount: '100.00',
    grace_period_days: 0,
    interest_free_days: 0
  };

  assert.equal(makeRenewalPreview(loan, '2026-09-19').accrued_interest, 0);
});

test('returns a validation response when renewal payment account details are missing', async () => {
  const response = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };

  await postLoanRenewal({
    params: { id: '5' },
    body: { payment_amount: '100' },
    adminUser: { user_id: 1 }
  }, response, () => assert.fail('Unexpected error handler call'));

  assert.equal(response.statusCode, 400);
  assert.equal(response.body.message, 'Select a valid fund account and payment method');
});
