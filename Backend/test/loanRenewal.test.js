const assert = require('node:assert/strict');
const test = require('node:test');
const { getLoanRenewalDetails, postLoanRenewal } = require('../src/controllers/loanController');
const { pool } = require('../src/config/db');
const {
  allocateRenewalPayment,
  assertRenewalDate,
  isLoanReviewDue,
  makeRenewalPreview,
  replayRenewals,
  releaseGold,
  renewLoan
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
    interestDiscount: 0,
    principalPaid: 30000,
    principalAfter: 20000
  });
});

test('discounts regular interest only and keeps late-payment fees payable', () => {
  const preview = {
    current_principal: 50000,
    regular_interest: 11000,
    late_payment_fee: 1500,
    accrued_interest: 12500,
    minimum_payment: 12500,
    total_due: 62500
  };

  assert.deepEqual(allocateRenewalPayment(preview, 7500, 5000), {
    paymentAmount: 7500,
    interestPaid: 7500,
    interestDiscount: 5000,
    principalPaid: 0,
    principalAfter: 50000
  });
  assert.throws(
    () => allocateRenewalPayment(preview, 1500, 11001),
    { code: 'INVALID_INTEREST_DISCOUNT' }
  );
});

test('a 50000 partial payment on a 60129 due leaves 10129 principal outstanding', () => {
  const preview = {
    current_principal: 50000,
    regular_interest: 10129,
    accrued_interest: 10129,
    minimum_payment: 10129,
    total_due: 60129
  };

  assert.deepEqual(allocateRenewalPayment(preview, 50000), {
    paymentAmount: 50000,
    interestPaid: 10129,
    interestDiscount: 0,
    principalPaid: 39871,
    principalAfter: 10129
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
    interestDiscount: 0,
    principalPaid: 0,
    principalAfter: 134100
  });
  assert.deepEqual(allocateRenewalPayment(preview, preview.total_due), {
    paymentAmount: 166195,
    interestPaid: 32095,
    interestDiscount: 0,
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
    interestDiscount: 0,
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
    interestDiscount: 0,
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
    interestDiscount: 0,
    principalPaid: 0,
    principalAfter: 0
  });
});

test('replays an interest discount without changing the principal balance', () => {
  const loan = {
    principal_amount: '1000.00',
    outstanding_principal: '1000.00',
    interest_calculation_start_date: '2026-01-01',
    maturity_date: '2026-12-01',
    interest_type: 'simple',
    interest_rate: '10.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0,
    loan_date: '2026-01-01'
  };
  const renewal = {
    renewal_date: '2026-02-01',
    payment_amount: '50.00',
    interest_discount: '50.00',
    discount_notes: 'Approved interest discount'
  };
  const replay = replayRenewals(loan, [], [renewal]);

  assert.equal(replay.renewals[0].interest_discount, '50.00');
  assert.equal(replay.renewals[0].interest_paid, '50.00');
  assert.equal(replay.renewals[0].principal_after, '1000.00');
  assert.equal(replay.loan.outstanding_principal, '1000.00');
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

test('allows future payment dates while keeping the loan start and supported date bounds', () => {
  const loan = { loan_date: '2022-01-01' };

  assert.doesNotThrow(() => assertRenewalDate(loan, '2028-07-14'));
  assert.throws(
    () => assertRenewalDate(loan, '2021-12-31'),
    { code: 'INVALID_RENEWAL_DATE' }
  );
  assert.throws(
    () => assertRenewalDate(loan, '9999-02-01'),
    { code: 'INVALID_RENEWAL_DATE' }
  );
});

test('replays later renewals against a newly inserted historical payment', () => {
  const loan = {
    principal_amount: '1000.00',
    outstanding_principal: '735.00',
    interest_calculation_start_date: '2026-03-01',
    maturity_date: '2027-02-01',
    interest_type: 'simple',
    interest_rate: '10.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0,
    loan_date: '2026-01-01'
  };
  const existingRenewal = {
    id: 8,
    renewal_date: '2026-03-01',
    period_start_date: '2026-01-01',
    previous_maturity_date: '2026-12-01',
    new_maturity_date: '2027-02-01',
    payment_amount: '200.00',
    interest_paid: '85.00',
    late_payment_fee: '0.00',
    principal_paid: '115.00',
    principal_before: '850.00',
    principal_after: '735.00',
    accrued_interest: '85.00'
  };
  const historicalPayment = {
    renewal_date: '2026-02-01',
    payment_amount: '250.00'
  };

  const replay = replayRenewals(
    loan,
    [existingRenewal],
    [existingRenewal, historicalPayment]
  );

  assert.equal(replay.renewals[0].interest_paid, '100.00');
  assert.equal(replay.renewals[0].principal_after, '850.00');
  assert.equal(replay.renewals[1].interest_paid, '85.00');
  assert.equal(replay.renewals[1].principal_paid, '115.00');
  assert.equal(replay.loan.outstanding_principal, '735.00');
  assert.equal(replay.loan.interest_calculation_start_date, '2026-03-01');
  assert.equal(replay.loan.maturity_date, '2027-02-01');
});

test('rejects a historical replay that would make a later recorded payment exceed its due', () => {
  const loan = {
    principal_amount: '1000.00',
    outstanding_principal: '0.00',
    interest_calculation_start_date: '2026-03-01',
    maturity_date: '2027-02-01',
    interest_type: 'simple',
    interest_rate: '10.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0,
    loan_date: '2026-01-01'
  };
  const laterPayment = {
    id: 8,
    renewal_date: '2026-03-01',
    period_start_date: '2026-01-01',
    payment_amount: '1200.00'
  };
  const historicalPayment = {
    renewal_date: '2026-02-01',
    payment_amount: '250.00'
  };

  assert.throws(
    () => replayRenewals(loan, [laterPayment], [laterPayment, historicalPayment]),
    { code: 'RENEWAL_REPLAY_CONFLICT' }
  );
});

test('records release with balance and keeps the loan active', async () => {
  const loan = {
    id: 21,
    customer_id: 1,
    principal_amount: '50000.00',
    outstanding_principal: '50000.00',
    interest_calculation_start_date: '2026-01-01',
    maturity_date: '2026-12-01',
    interest_type: 'simple',
    interest_rate: '2.0000',
    interest_frequency: 'monthly',
    grace_period_days: 0,
    interest_free_days: 0,
    loan_status: 'Active',
    release_status: 'Not Ready'
  };
  let releaseInsert;
  let loanUpdate;
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async query(sql) {
      if (sql.includes('AS release_date, CURRENT_TIMESTAMP()')) {
        return [[{ release_date: '2026-12-04', released_at: '2026-12-04 12:00:00' }], []];
      }
      if (sql.includes('AS release_date')) return [[{ release_date: '2026-12-04' }], []];
      throw new Error(`Unexpected release query: ${sql}`);
    },
    async execute(sql, params) {
      if (sql.includes('SELECT * FROM loans WHERE id = ? FOR UPDATE')) return [[loan], []];
      if (sql.includes('SELECT id FROM loan_gold_releases')) return [[], []];
      if (sql.includes('INSERT INTO loan_gold_releases')) {
        releaseInsert = { sql, params };
        return [{ insertId: 51 }, []];
      }
      if (sql.includes('UPDATE loans SET loan_status')) {
        loanUpdate = { sql, params };
        [loan.loan_status, loan.release_status, loan.gold_released_at, loan.gold_released_to] = params;
        return [{ affectedRows: 1 }, []];
      }
      if (sql.includes('FROM loans l JOIN loan_customers c')) return [[loan], []];
      if (sql.includes('FROM loan_gold_releases WHERE loan_id')) {
        return [[{
          id: 51,
          outstanding_principal_at_release: releaseInsert.params[4],
          accrued_interest_at_release: releaseInsert.params[5],
          total_due_at_release: releaseInsert.params[6]
        }], []];
      }
      throw new Error(`Unexpected release query: ${sql}`);
    }
  };
  const originalGetConnection = pool.getConnection;
  pool.getConnection = async () => connection;

  try {
    const result = await releaseGold(
      21,
      'Test Customer',
      'Customer requested release with an approved balance',
      '/uploads/release.pdf',
      1,
      true
    );

    assert.ok(releaseInsert);
    assert.equal((releaseInsert.sql.match(/\?/g) || []).length, releaseInsert.params.length);
    assert.equal(releaseInsert.params.length, 9);
    assert.ok(loanUpdate);
    assert.equal((loanUpdate.sql.match(/\?/g) || []).length, loanUpdate.params.length);
    assert.equal(result.preview.current_principal, 50000);
    assert.equal(result.loan.loan_status, 'Active');
    assert.equal(result.loan.release_status, 'Released with Balance');
    assert.equal(result.release.outstanding_principal_at_release, '50000.00');
    assert.equal(result.release.total_due_at_release, result.preview.total_due.toFixed(2));
  } finally {
    pool.getConnection = originalGetConnection;
  }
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

test('does not require a reason when an interest discount is submitted', async () => {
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
    body: {
      payment_amount: '100',
      interest_discount: '10',
      payment_date: '2026-02-31',
      account_id: '1',
      payment_method: 'Cash'
    },
    adminUser: { user_id: 1 }
  }, response, () => assert.fail('Unexpected error handler call'));

  assert.equal(response.statusCode, 400);
  assert.equal(response.body.message, 'Payment date must be a valid date');
});

test('rejects invalid payment dates when loading a renewal preview', async () => {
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

  await getLoanRenewalDetails({
    params: { id: '5' },
    query: { payment_date: '2026-02-31' }
  }, response, () => assert.fail('Unexpected error handler call'));

  assert.equal(response.statusCode, 400);
  assert.equal(response.body.message, 'Payment date must be a valid date');
});

test('rejects invalid payment dates before recording a renewal payment', async () => {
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
    body: {
      payment_amount: '100',
      payment_date: '2026-02-31',
      account_id: '1',
      payment_method: 'Cash'
    },
    adminUser: { user_id: 1 }
  }, response, () => assert.fail('Unexpected error handler call'));

  assert.equal(response.statusCode, 400);
  assert.equal(response.body.message, 'Payment date must be a valid date');
});

test('records a renewal and updates the loan using the final replayed balance', async () => {
  const renewalDate = '2026-12-04';
  const loan = {
    id: 20,
    loan_number: 'GL-20260101-000020',
    customer_name: 'Test Customer',
    principal_amount: '58473.00',
    outstanding_principal: '58473.00',
    fixed_interest_amount: '12864.00',
    interest_type: 'simple',
    interest_rate: '2.0000',
    interest_frequency: 'monthly',
    interest_calculation_start_date: '2026-01-01',
    loan_date: '2026-01-01',
    maturity_date: '2026-12-01',
    grace_period_days: 0,
    interest_free_days: 0,
    loan_status: 'Active',
    release_status: 'Released with Balance'
  };
  loan.loan_status = 'Active';
  const preview = makeRenewalPreview(loan, renewalDate);
  let loanUpdate;
  let renewalInsert;
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async query() {
      return [[{ renewal_date: renewalDate }], []];
    },
    async execute(sql, params) {
      if (sql.includes('FROM loans l JOIN loan_customers c')) return [[loan], []];
      if (sql.includes('SELECT * FROM loans WHERE id = ? FOR UPDATE')) return [[loan], []];
      if (sql.includes('SELECT * FROM loan_renewals WHERE idempotency_key')) return [[], []];
      if (sql.includes('FROM fund_accounts WHERE id = ?')) return [[{ id: 3, is_active: 1 }], []];
      if (sql.includes('SELECT * FROM loan_renewals WHERE loan_id')) return [[], []];
      if (sql.includes('INSERT INTO loan_renewals')) {
        renewalInsert = { sql, params };
        return [{ insertId: 31 }, []];
      }
      if (sql.includes('SELECT id FROM fund_transactions')) return [[], []];
      if (sql.includes('INSERT INTO fund_transactions')) return [{ insertId: 41 }, []];
      if (sql.includes('UPDATE loans SET outstanding_principal')) {
        loanUpdate = { sql, params };
        [
          loan.outstanding_principal,
          loan.fixed_interest_amount,
          loan.interest_calculation_start_date,
          loan.maturity_date,
          loan.loan_status,
          loan.release_status
        ] = params;
        return [{ affectedRows: 1 }, []];
      }
      if (sql.includes('FROM loan_renewals WHERE loan_id')) return [[], []];
      throw new Error(`Unexpected renewal query: ${sql}`);
    }
  };
  const originalGetConnection = pool.getConnection;
  pool.getConnection = async () => connection;

  try {
    const result = await renewLoan(20, preview.total_due - 1000, 1, {
      account_id: 3,
      payment_method: 'Cash',
      payment_date: renewalDate,
      interest_discount: 1000,
      idempotency_key: 'renewal-test-20'
    });

    assert.ok(renewalInsert);
    assert.equal((renewalInsert.sql.match(/\?/g) || []).length, renewalInsert.params.length);
    assert.equal(renewalInsert.params[7], '1000.00');
    assert.equal(renewalInsert.params[16], null);
    assert.ok(loanUpdate);
    assert.equal((loanUpdate.sql.match(/\?/g) || []).length, loanUpdate.params.length);
    assert.deepEqual(loanUpdate.params, [
      '0.00',
      '0.00',
      renewalDate,
      '2026-12-01',
      'Completed',
      'Released',
      20
    ]);
    assert.equal(result.loan.outstanding_principal, '0.00');
    assert.equal(result.loan.loan_status, 'Completed');
    assert.equal(result.loan.release_status, 'Released');
  } finally {
    pool.getConnection = originalGetConnection;
  }
});
