const assert = require('node:assert/strict');
const test = require('node:test');
const { calculateLoanAmount, calculateMetalValuation, normalizeLoan, postLoan } = require('../src/controllers/loanController');

test('requires a pledged gold image when creating a loan', async () => {
  let responseStatus;
  let responseBody;
  const response = {
    status(status) {
      responseStatus = status;
      return this;
    },
    json(body) {
      responseBody = body;
      return this;
    }
  };

  await postLoan({ body: {} }, response, (error) => {
    throw error;
  });

  assert.equal(responseStatus, 400);
  assert.equal(responseBody.message, 'A gold image is required to create a loan');
});

test('accepts a manually entered loan amount without tying it to the gold valuation', () => {
  const input = {
    customer_id: '1',
    jewellery_type: 'Bangle',
    gold_purity: '22K',
    metal_type: 'Gold',
    gross_weight: '10',
    stone_weight: '0',
    principal_amount: '4200',
    loan_amount_mode: 'manual',
    interest_type: 'simple',
    interest_rate: '12',
    interest_frequency: 'monthly',
    interest_calculation_start_date: '2026-10-17',
    day_count_convention: 'actual_365',
    loan_date: '2026-10-17',
    maturity_date: '2027-10-17',
    payment_frequency: 'monthly',
    loan_status: 'Active',
    manual_bill_no: '  MANUAL-42  ',
    invest_shop: '  Main Branch  '
  };
  const { loan, error } = normalizeLoan(input);

  assert.equal(error, undefined);
  assert.equal(loan.principal_amount, '4200.0000');
  assert.equal(loan.manual_bill_no, 'MANUAL-42');
  assert.equal(loan.invest_shop, 'Main Branch');

  const tooLongManualBill = normalizeLoan({ ...input, manual_bill_no: 'x'.repeat(101) });
  assert.equal(tooLongManualBill.error, 'Manual Bill No must be 100 characters or fewer');
  const tooLongInvestShop = normalizeLoan({ ...input, invest_shop: 'x'.repeat(151) });
  assert.equal(tooLongInvestShop.error, 'Invest Shop must be 150 characters or fewer');

  const blankOptionalFields = normalizeLoan({ ...input, manual_bill_no: '   ', invest_shop: '' });
  assert.equal(blankOptionalFields.error, undefined);
  assert.equal(blankOptionalFields.loan.manual_bill_no, null);
  assert.equal(blankOptionalFields.loan.invest_shop, null);
});

test('calculates half the gold valuation in automatic mode', () => {
  assert.equal(calculateLoanAmount(5000), '2500.00');
  const { loanAmountMode, error } = normalizeLoan({
    customer_id: '1',
    jewellery_type: 'Bangle',
    gold_purity: '22K',
    gross_weight: '10',
    stone_weight: '0',
    principal_amount: '2500',
    loan_amount_mode: 'auto',
    interest_type: 'simple',
    interest_rate: '12',
    interest_frequency: 'monthly',
    interest_calculation_start_date: '2026-10-17',
    day_count_convention: 'actual_365',
    loan_date: '2026-10-17',
    maturity_date: '2027-10-17',
    payment_frequency: 'monthly',
    loan_status: 'Active'
  });

  assert.equal(error, undefined);
  assert.equal(loanAmountMode, 'auto');
});

test('normalizes API-defined metal names for loan collateral', () => {
  const baseLoan = {
    customer_id: '1',
    jewellery_type: 'Other',
    gross_weight: '2',
    stone_weight: '0',
    principal_amount: '100',
    interest_type: 'simple',
    interest_rate: '12',
    interest_frequency: 'monthly',
    interest_calculation_start_date: '2026-10-17',
    day_count_convention: 'actual_365',
    loan_date: '2026-10-17',
    maturity_date: '2027-10-17',
    payment_frequency: 'monthly',
    loan_status: 'Active'
  };
  for (const [metal, purity] of [
    ['Silver', '999'],
    ['Platinum', '950'],
    ['Diamond', 'D-F / VVS'],
    ['Copper', '99']
  ]) {
    const { loan, error } = normalizeLoan({
      ...baseLoan,
      metal_type: metal,
      gold_purity: purity
    });
    assert.equal(error, undefined);
    assert.equal(loan.metal_type, metal);
  }
  assert.equal(normalizeLoan({ ...baseLoan, metal_type: 'x'.repeat(101), gold_purity: '99' }).error,
    'Metal type is required and must be 100 characters or fewer');
  assert.equal(normalizeLoan({ ...baseLoan, metal_type: 'Copper', gold_purity: 'x'.repeat(51) }).error,
    'gold purity is required and must be 50 characters or fewer');
  assert.equal(calculateMetalValuation(2, 250000), '500000.00');
});
