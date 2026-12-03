const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const { postCustomer, putCustomer } = require('../src/controllers/loanCustomerController');
const { updateLoanCustomer } = require('../src/modules/loanCustomerModule');

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
}

test('returns a clear toast-ready conflict for duplicate mobile or email on customer creation', async (context) => {
  const originalGetConnection = pool.getConnection;
  let duplicateCustomer;
  pool.getConnection = async () => ({
    async beginTransaction() {},
    async rollback() {},
    release() {},
    async execute(query) {
      if (query.includes('FROM loan_customers')) return [[duplicateCustomer]];
      throw new Error(`Unexpected query: ${query}`);
    }
  });
  context.after(() => { pool.getConnection = originalGetConnection; });

  for (const scenario of [
    {
      duplicate: { id: 8, customer_code: 'CUS-000008', full_name: 'Nishanth', mobile: '1234567890', email: 'old@example.com' },
      body: { full_name: 'Another Person', mobile: '123-456-7890', email: 'new@example.com', gender: 'Male' },
      expected: /mobile number.*Nishanth.*CUS-000008/i
    },
    {
      duplicate: { id: 9, customer_code: 'CUS-000009', full_name: 'Sowmiya', mobile: '9999999999', email: 'same@example.com' },
      body: { full_name: 'Another Person', mobile: '1234567890', email: 'SAME@example.com', gender: 'Female' },
      expected: /email address.*Sowmiya.*CUS-000009/i
    }
  ]) {
    duplicateCustomer = scenario.duplicate;
    const response = createResponse();
    await postCustomer({ body: scenario.body }, response, (error) => { throw error; });
    assert.equal(response.statusCode, 409);
    assert.match(response.body.message, scenario.expected);
  }
});

test('returns a clear conflict when editing a customer to use another customer email', async (context) => {
  const originalExecute = pool.execute;
  const originalGetConnection = pool.getConnection;
  const existingCustomer = {
    id: 4,
    customer_code: 'CUS-000004',
    user_id: 14,
    full_name: 'Current Customer',
    mobile: '1111111111',
    email: 'current@example.com',
    gender: 'Male',
    photo_url: null
  };
  pool.execute = async (query) => {
    if (query.includes('FROM loan_customers WHERE id = ?')) return [[existingCustomer]];
    throw new Error(`Unexpected pool query: ${query}`);
  };
  pool.getConnection = async () => ({
    async beginTransaction() {},
    async rollback() {},
    release() {},
    async execute(query) {
      if (query.startsWith('SELECT id, user_id, mobile, email')) return [[existingCustomer]];
      if (query.includes('FROM loan_customers')) {
        return [[{
          id: 9,
          customer_code: 'CUS-000009',
          full_name: 'Existing Email Owner',
          mobile: '9999999999',
          email: 'taken@example.com'
        }]];
      }
      throw new Error(`Unexpected connection query: ${query}`);
    }
  });
  context.after(() => {
    pool.execute = originalExecute;
    pool.getConnection = originalGetConnection;
  });

  const response = createResponse();
  await putCustomer({
    params: { id: '4' },
    body: {
      full_name: 'Current Customer',
      mobile: '1111111111',
      email: 'taken@example.com',
      gender: 'Male'
    }
  }, response, (error) => { throw error; });

  assert.equal(response.statusCode, 409);
  assert.match(response.body.message, /email address.*Existing Email Owner.*CUS-000009/i);
});

test('allows partial customer updates without changing the linked account contacts', async (context) => {
  const originalExecute = pool.execute;
  const originalGetConnection = pool.getConnection;
  const existingCustomer = {
    id: 4,
    customer_code: 'CUS-000004',
    user_id: 14,
    full_name: 'Current Customer',
    mobile: '1111111111',
    email: 'current@example.com',
    kyc_status: 'Pending'
  };
  const statements = [];
  pool.execute = async (query) => {
    if (query.includes('FROM loan_customers WHERE id = ?')) {
      return [[{ ...existingCustomer, kyc_status: 'Verified' }]];
    }
    throw new Error(`Unexpected pool query: ${query}`);
  };
  pool.getConnection = async () => ({
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(query) {
      statements.push(query);
      if (query.startsWith('SELECT id, user_id, mobile, email')) return [[existingCustomer]];
      if (query.startsWith('UPDATE loan_customers SET')) return [{ affectedRows: 1 }];
      throw new Error(`Unexpected connection query: ${query}`);
    }
  });
  context.after(() => {
    pool.execute = originalExecute;
    pool.getConnection = originalGetConnection;
  });

  await updateLoanCustomer('4', { kyc_status: 'Verified' });

  assert.equal(statements.some((query) => query.startsWith('UPDATE users SET')), false);
  assert.ok(statements.some((query) => query.startsWith('UPDATE loan_customers SET `kyc_status`')));
});
