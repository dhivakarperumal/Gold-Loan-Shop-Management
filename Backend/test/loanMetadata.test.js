const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const { listGoldReleaseEligible, listLoansForCustomer, listLoansForUser, updateLoan } = require('../src/modules/loanModule');

test('updates manual bill and invest shop values on an existing loan', async (context) => {
  const originalExecute = pool.execute;
  let updateQuery = '';
  let updateParams = [];
  pool.execute = async (query, params) => {
    if (query.startsWith('SELECT l.*')) {
      return [[{ principal_amount: '4200.00', outstanding_principal: '4200.00' }]];
    }
    if (query.startsWith('UPDATE loans SET')) {
      updateQuery = query;
      updateParams = params;
      return [{ affectedRows: 1 }];
    }
    throw new Error(`Unexpected query: ${query}`);
  };
  context.after(() => { pool.execute = originalExecute; });

  await updateLoan('17', {
    principal_amount: '4200.0000',
    manual_bill_no: 'MANUAL-42',
    invest_shop: 'Main Branch'
  });

  const columns = [...updateQuery.matchAll(/`([^`]+)` = \?/g)].map(([, column]) => column);
  assert.equal(updateParams[columns.indexOf('manual_bill_no')], 'MANUAL-42');
  assert.equal(updateParams[columns.indexOf('invest_shop')], 'Main Branch');
});

test('returns manual bill and invest shop values in customer and user loan lists', async (context) => {
  const originalExecute = pool.execute;
  const queries = [];
  pool.execute = async (query) => {
    queries.push(query);
    return [[{ manual_bill_no: 'MANUAL-42', invest_shop: 'Main Branch' }]];
  };
  context.after(() => { pool.execute = originalExecute; });

  const [customerLoans] = await listLoansForCustomer('1');
  const [userLoans] = await listLoansForUser('2');

  assert.equal(customerLoans.manual_bill_no, 'MANUAL-42');
  assert.equal(customerLoans.invest_shop, 'Main Branch');
  assert.equal(userLoans.manual_bill_no, 'MANUAL-42');
  assert.equal(userLoans.invest_shop, 'Main Branch');
  assert.match(queries[0], /SELECT id, loan_number, manual_bill_no, invest_shop/);
  assert.match(queries[1], /SELECT l\.id, l\.loan_number, l\.manual_bill_no, l\.invest_shop/);
});

test('includes collected payment totals in the gold release loan list', async (context) => {
  const originalQuery = pool.query;
  let listQuery = '';
  pool.query = async (query) => {
    listQuery = query;
    return [[{ id: 17, principal_amount: '4200.00', amount_paid: '4560.00' }]];
  };
  context.after(() => { pool.query = originalQuery; });

  const [loan] = await listGoldReleaseEligible();

  assert.equal(loan.amount_paid, '4560.00');
  assert.match(listQuery, /SUM\(renewal\.payment_amount\)/);
  assert.match(listQuery, /AS amount_paid/);
});
