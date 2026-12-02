const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const {
  createBilling,
  markExistingBillsCollectedOnce,
  updateBilling
} = require('../src/modules/billingModule');

test('new bills are saved as fully collected without creating payment entries', async () => {
  const originalExecute = pool.execute;
  let insertedValues;
  pool.execute = async (query, values) => {
    if (query.includes('INSERT INTO billings')) {
      insertedValues = values;
      return [{ insertId: 42 }];
    }
    if (query.includes('FROM billings WHERE id = ?')) {
      return [[{ id: 42, payment_method: 'UPI', paid_amount: 250, balance_due: 0 }]];
    }
    throw new Error(`Unexpected billing query: ${query}`);
  };

  try {
    const bill = await createBilling({
      invoice_no: 'BILL-TEST',
      customers: [],
      products: [],
      exchanges: [],
      payment_type: 'FULL_PAYMENT',
      payment_method: 'UPI',
      sub_total: 250,
      discount_amount: 0,
      gst_amount: 0,
      total_amount: 250
    });

    assert.equal(insertedValues[5], 'UPI');
    assert.equal(insertedValues[6], 'exclusive');
    assert.equal(insertedValues[10], 250);
    assert.equal(insertedValues[11], 250);
    assert.equal(insertedValues[12], 0);
    assert.equal(bill.payment_method, 'UPI');
    assert.equal(bill.paid_amount, 250);
    assert.equal(bill.balance_due, 0);
  } finally {
    pool.execute = originalExecute;
  }
});

test('bill edits persist the selected payment method', async () => {
  const originalExecute = pool.execute;
  let updateValues;
  pool.execute = async (query, values) => {
    if (query.startsWith('UPDATE billings')) {
      updateValues = values;
      return [{ affectedRows: 1 }];
    }
    if (query.includes('FROM billings WHERE id = ?')) {
      return [[{ id: 42, payment_method: 'Card' }]];
    }
    throw new Error(`Unexpected billing query: ${query}`);
  };

  try {
    const bill = await updateBilling(42, {
      customers: [],
      products: [],
      exchanges: [],
      payment_type: 'FULL_PAYMENT',
      payment_method: 'Card',
      tax_mode: 'inclusive',
      sub_total: 250,
      discount_amount: 0,
      gst_amount: 0,
      total_amount: 250
    });
    assert.equal(updateValues[4], 'Card');
    assert.equal(updateValues[5], 'inclusive');
    assert.equal(bill.payment_method, 'Card');
  } finally {
    pool.execute = originalExecute;
  }
});

test('existing unpaid bills are marked collected only once', async () => {
  const originalGetConnection = pool.getConnection;
  let migrationInsertCount = 0;
  let updateCount = 0;
  pool.getConnection = async () => ({
    beginTransaction: async () => {},
    execute: async (query, values) => {
      if (query.includes('INSERT IGNORE INTO billing_migrations')) {
        assert.deepEqual(values, ['mark-existing-bills-collected-v1']);
        migrationInsertCount += 1;
        return [{ affectedRows: migrationInsertCount === 1 ? 1 : 0 }];
      }
      if (query.startsWith('UPDATE billings SET paid_amount = total_amount')) {
        assert.match(query, /balance_due > 0 OR paid_amount < total_amount/);
        updateCount += 1;
        return [{ affectedRows: 3 }];
      }
      throw new Error(`Unexpected migration query: ${query}`);
    },
    commit: async () => {},
    rollback: async () => {},
    release: () => {}
  });

  try {
    await markExistingBillsCollectedOnce();
    await markExistingBillsCollectedOnce();
    assert.equal(updateCount, 1);
  } finally {
    pool.getConnection = originalGetConnection;
  }
});
