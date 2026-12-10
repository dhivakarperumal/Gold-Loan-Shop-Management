const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const {
  createBilling,
  createBillingFromTackOrder,
  initializeBillingModule,
  markExistingBillsCollectedOnce,
  recordBillingPayment,
  repairTakeOrderAdvanceBalancesOnce,
  updateBilling
} = require('../src/modules/billingModule');

test('billing startup adds the missing take-order link column and index', async () => {
  const originalQuery = pool.query;
  const originalGetConnection = pool.getConnection;
  const queries = [];
  pool.query = async (query) => {
    queries.push(query);
    if (query.startsWith('SHOW COLUMNS FROM billings LIKE')) {
      const [, column] = query.match(/LIKE '([^']+)'/);
      return [['tack_order_id', 'cash_refund_amount'].includes(column) ? [] : [{ Field: column }]];
    }
    if (query.startsWith('SHOW INDEX FROM billings')) return [[]];
    return [[]];
  };
  pool.getConnection = async () => ({
    beginTransaction: async () => {},
    execute: async () => [{ affectedRows: 0 }],
    commit: async () => {},
    rollback: async () => {},
    release: () => {}
  });

  try {
    await initializeBillingModule();
    assert.ok(queries.some((query) => query.includes('tack_order_id BIGINT UNSIGNED NULL')));
    assert.ok(queries.some((query) => query.includes('cash_refund_amount DECIMAL(12,2)')));
    assert.ok(queries.some((query) => query.includes('CREATE INDEX idx_billings_tack_order_id')));
  } finally {
    pool.query = originalQuery;
    pool.getConnection = originalGetConnection;
  }
});

test('new bills are saved as fully collected without creating payment entries', async () => {
  const originalExecute = pool.execute;
  let insertedValues;
  pool.execute = async (query, values) => {
    if (query.includes('FROM loan_customers')) return [[{ user_id: 17 }]];
    if (query.includes('INSERT INTO billings')) {
      insertedValues = values;
      return [{ insertId: 42 }];
    }
    if (query.includes('FROM billings b') && query.includes('WHERE b.id = ?')) {
      return [[{ id: 42, user_id: insertedValues[14], payment_method: 'UPI', total_amount: 250, paid_amount: 250, balance_due: 0, cash_refund_amount: insertedValues[13] }]];
    }
    throw new Error(`Unexpected billing query: ${query}`);
  };

  try {
    const bill = await createBilling({
      invoice_no: 'BILL-TEST',
      customers: [{ phone: '123' }],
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
    assert.equal(insertedValues[13], 0);
    assert.equal(insertedValues[14], 17);
    assert.equal(bill.user_id, 17);
    assert.equal(bill.payment_method, 'UPI');
    assert.equal(bill.paid_amount, 250);
    assert.equal(bill.balance_due, 0);
    assert.equal(bill.cash_refund_amount, 0);
  } finally {
    pool.execute = originalExecute;
  }
});

test('bill edits persist the selected payment method', async () => {
  const originalExecute = pool.execute;
  let updateValues;
  pool.execute = async (query, values) => {
    if (query.includes('FROM loan_customers')) return [[{ user_id: 17 }]];
    if (query.startsWith('UPDATE billings')) {
      updateValues = values;
      return [{ affectedRows: 1 }];
    }
    if (query.includes('FROM billings b') && query.includes('WHERE b.id = ?')) {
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
      total_amount: 250,
      cash_refund_amount: 100
    });
    assert.equal(updateValues[4], 'Card');
    assert.equal(updateValues[5], 'inclusive');
    assert.equal(updateValues[12], 100);
    assert.equal(bill.payment_method, 'Card');
  } finally {
    pool.execute = originalExecute;
  }
});

test('recorded take-order payments update the bill and order balances atomically', async () => {
  const originalGetConnection = pool.getConnection;
  const originalExecute = pool.execute;
  const events = [];
  let billUpdateValues;
  let orderUpdateValues;
  pool.getConnection = async () => ({
    beginTransaction: async () => events.push('begin'),
    execute: async (query, values) => {
      if (query.includes('FROM billings WHERE id = ? FOR UPDATE')) {
        return [[{
          id: 33,
          invoice_no: 'BILL-TEST',
          customers: JSON.stringify([{ name: 'Customer' }]),
          total_amount: 20752.79,
          paid_amount: 752.79,
          tack_order_id: 17
        }]];
      }
      if (query.includes('FROM fund_accounts WHERE id = ?')) return [[{ id: 1, is_active: 1 }]];
      if (query.includes('INSERT INTO billing_payments')) return [{ insertId: 5 }];
      if (query.includes('INSERT INTO fund_transactions')) return [{ insertId: 8 }];
      if (query.startsWith('UPDATE billings SET paid_amount')) {
        billUpdateValues = values;
        events.push('update-bill');
        return [{ affectedRows: 1 }];
      }
      if (query.startsWith('UPDATE tack_orders SET paid_amount')) {
        orderUpdateValues = values;
        events.push('update-order');
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unexpected payment query: ${query}`);
    },
    commit: async () => events.push('commit'),
    rollback: async () => events.push('rollback'),
    release: () => events.push('release')
  });
  pool.execute = async (query, values) => {
    if (query.includes('FROM billings b') && query.includes('WHERE b.id = ?')) {
      assert.deepEqual(values, [33]);
      return [[{
        id: 33,
        total_amount: 20752.79,
        paid_amount: 20752.79,
        balance_due: 0,
        tack_order_id: 17
      }]];
    }
    throw new Error(`Unexpected payment result query: ${query}`);
  };

  try {
    const bill = await recordBillingPayment(33, {
      payment_kind: 'PAYMENT',
      account_id: 1,
      amount: '20000.00',
      payment_method: 'Cash',
      payment_date: '2026-12-03 15:23:00',
      idempotency_key: 'take-order-17-payment-test'
    });

    assert.deepEqual(billUpdateValues, ['20752.79', '20752.79', 33]);
    assert.deepEqual(orderUpdateValues, ['20752.79', '0.00', 'Paid', 17]);
    assert.equal(bill.balance_due, 0);
    assert.deepEqual(events, ['begin', 'update-bill', 'update-order', 'commit', 'release']);
  } finally {
    pool.getConnection = originalGetConnection;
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

test('legacy Take Order bills are restored to their advance balances only once', async () => {
  const originalGetConnection = pool.getConnection;
  let migrationInsertCount = 0;
  let updateCount = 0;
  let orderUpdateCount = 0;
  pool.getConnection = async () => ({
    beginTransaction: async () => {},
    execute: async (query, values) => {
      if (query.includes('INSERT IGNORE INTO billing_migrations')) {
        assert.deepEqual(values, ['repair-take-order-advance-balances-v1']);
        migrationInsertCount += 1;
        return [{ affectedRows: migrationInsertCount === 1 ? 1 : 0 }];
      }
      if (query.includes('UPDATE billings b')) {
        assert.match(query, /payment_type = 'FULL_PAYMENT'/);
        assert.match(query, /JOIN tack_orders t ON t\.id = b\.tack_order_id/);
        assert.match(query, /t\.advance_amount/);
        assert.match(query, /NOT EXISTS/);
        updateCount += 1;
        return [{ affectedRows: 2 }];
      }
      if (query.includes('UPDATE tack_orders t')) {
        assert.match(query, /JOIN billings b ON b\.tack_order_id = t\.id/);
        orderUpdateCount += 1;
        return [{ affectedRows: 2 }];
      }
      throw new Error(`Unexpected migration query: ${query}`);
    },
    commit: async () => {},
    rollback: async () => {},
    release: () => {}
  });

  try {
    await repairTakeOrderAdvanceBalancesOnce();
    await repairTakeOrderAdvanceBalancesOnce();
    assert.equal(updateCount, 1);
    assert.equal(orderUpdateCount, 1);
  } finally {
    pool.getConnection = originalGetConnection;
  }
});

test('take-order bills support legacy unit prices and record collection atomically', async () => {
  const originalGetConnection = pool.getConnection;
  const originalExecute = pool.execute;
  const insertValues = [];
  const events = [];
  let orderUpdateValues;
  const order = {
    id: 7,
    order_status: 'Ready',
    customer: JSON.stringify({ name: 'Customer', phone: '123', email: '', address: 'Shop street' }),
    items: JSON.stringify([{
      product_id: 3,
      product_name: 'Gold chain',
      quantity: 2,
      price: 1200,
      category: 'Chain',
      purity: '22K'
    }]),
    sub_total: 2400,
    discount_amount: 100,
    gst_amount: 0,
    total_amount: 2300,
    advance_amount: 500
  };
  pool.getConnection = async () => ({
    beginTransaction: async () => events.push('begin'),
    execute: async (query, values) => {
      if (query.includes('FROM receipt_settings')) {
        return [[{ settings_json: JSON.stringify({ shopName: 'Sri Golds' }) }]];
      }
      if (query.includes('SELECT next_number')) return [[{ next_number: 0 }]];
      if (query.includes('FROM billings WHERE invoice_no REGEXP')) return [[{ max_number: 0 }]];
      if (query.includes('admin_code_sequences')) return [{ affectedRows: 1 }];
      if (query.includes('FROM tack_orders')) return [[order]];
      if (query.includes('FROM billings WHERE tack_order_id')) return [[]];
      if (query.includes('FROM loan_customers')) return [[{ user_id: 17 }]];
      if (query.includes('INSERT INTO billings')) {
        insertValues.push(...values);
        events.push('insert');
        return [{ insertId: 42 }];
      }
      if (query.startsWith('UPDATE tack_orders')) {
        orderUpdateValues = values;
        events.push('update-order');
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unexpected take-order billing query: ${query}`);
    },
    commit: async () => events.push('commit'),
    rollback: async () => events.push('rollback'),
    release: () => events.push('release')
  });
  pool.execute = async (query, values) => {
    if (query.includes('FROM billings b') && query.includes('WHERE b.id = ?')) {
      assert.deepEqual(values, [42]);
      return [[{
        id: 42,
        invoice_no: insertValues[0],
        tack_order_id: 7,
        total_amount: insertValues[9],
        paid_amount: insertValues[10],
        balance_due: insertValues[11]
      }]];
    }
    throw new Error(`Unexpected pool billing query: ${query}`);
  };

  try {
    const result = await createBillingFromTackOrder(7, {
      collected_amount: 1800,
      payment_method: 'Other'
    });
    const savedProducts = JSON.parse(insertValues[2]);
    assert.equal(result.created, true);
    assert.equal(result.bill.tack_order_id, 7);
    assert.equal(insertValues[5], 'Other');
    assert.equal(insertValues[10], 2300);
    assert.equal(insertValues[11], 0);
    assert.equal(result.bill.paid_amount, 2300);
    assert.equal(result.bill.balance_due, 0);
    assert.deepEqual(orderUpdateValues, [2300, 0, 'Paid', 7]);
    assert.equal(insertValues[13], 17);
    assert.equal(savedProducts[0].price, 2400);
    assert.equal(savedProducts[0].quantity, 2);
    assert.deepEqual(events, ['begin', 'insert', 'update-order', 'commit', 'release']);

    const insertLength = insertValues.length;
    await assert.rejects(createBillingFromTackOrder(7, {
      collected_amount: 1800.01,
      payment_method: 'Other'
    }), {
      code: 'TACK_ORDER_BILL_DATA_INVALID',
      message: /cannot exceed the remaining balance/
    });
    assert.equal(insertValues.length, insertLength);
  } finally {
    pool.getConnection = originalGetConnection;
    pool.execute = originalExecute;
  }
});

test('take-order Exchange Gold collection uses the server-calculated remaining balance', async () => {
  const originalGetConnection = pool.getConnection;
  const originalExecute = pool.execute;
  const insertValues = [];
  const order = {
    id: 7,
    order_status: 'Ready',
    customer: JSON.stringify({ name: 'Customer', phone: '123', email: '', address: 'Shop street' }),
    items: JSON.stringify([{
      product_id: 3,
      product_name: 'Gold chain',
      quantity: 1,
      total_price: 2400
    }]),
    sub_total: 2400,
    gst_included: true,
    gst_rate: 10,
    discount_amount: 100,
    gst_amount: 240,
    total_amount: 2540,
    advance_amount: 500
  };
  pool.getConnection = async () => ({
    beginTransaction: async () => {},
    execute: async (query, values) => {
      if (query.includes('FROM receipt_settings')) {
        return [[{ settings_json: JSON.stringify({ shopName: 'Sri Golds' }) }]];
      }
      if (query.includes('SELECT next_number')) return [[{ next_number: 0 }]];
      if (query.includes('FROM billings WHERE invoice_no REGEXP')) return [[{ max_number: 0 }]];
      if (query.includes('admin_code_sequences')) return [{ affectedRows: 1 }];
      if (query.includes('FROM tack_orders')) return [[order]];
      if (query.includes('FROM billings WHERE tack_order_id')) return [[]];
      if (query.includes('FROM loan_customers')) return [[{ user_id: 17 }]];
      if (query.includes('INSERT INTO billings')) {
        insertValues.push(...values);
        return [{ insertId: 43 }];
      }
      if (query.startsWith('UPDATE tack_orders')) {
        assert.deepEqual(values, [2420, 0, 'Paid', 7]);
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unexpected take-order billing query: ${query}`);
    },
    commit: async () => {},
    rollback: async () => {},
    release: () => {}
  });
  pool.execute = async (query, values) => {
    if (query.includes('FROM billings b') && query.includes('WHERE b.id = ?')) {
      assert.deepEqual(values, [43]);
      return [[{
        id: 43,
        payment_type: insertValues[4],
        total_amount: insertValues[9],
        paid_amount: insertValues[10],
        balance_due: insertValues[11]
      }]];
    }
    throw new Error(`Unexpected pool billing query: ${query}`);
  };

  try {
    const result = await createBillingFromTackOrder(7, {
      payment_type: 'EXCHANGE_GOLD',
      collected_amount: 1920.01,
      collect_remaining: true,
      exchanges: [{ product_name: 'Gold exchange item', credit_amount: 100 }]
    });
    const savedExchanges = JSON.parse(insertValues[3]);
    assert.equal(insertValues[4], 'EXCHANGE_GOLD');
    assert.equal(insertValues[8], 220);
    assert.equal(insertValues[9], 2420);
    assert.equal(insertValues[10], 2420);
    assert.equal(insertValues[11], 0);
    assert.equal(savedExchanges[0].credit_amount, 100);
    assert.equal(result.bill.balance_due, 0);
  } finally {
    pool.getConnection = originalGetConnection;
    pool.execute = originalExecute;
  }
});

test('take-order bill retries return the existing bill without creating a duplicate', async () => {
  const originalGetConnection = pool.getConnection;
  const originalExecute = pool.execute;
  const events = [];
  pool.getConnection = async () => ({
    beginTransaction: async () => events.push('begin'),
    execute: async (query) => {
      if (query.includes('FROM tack_orders')) return [[{ id: 7, order_status: 'Bill Completed' }]];
      if (query.includes('FROM billings WHERE tack_order_id')) return [[{ id: 42 }]];
      if (query.includes('FROM loan_customers')) return [[{ user_id: 17 }]];
      throw new Error(`Unexpected take-order billing query: ${query}`);
    },
    commit: async () => events.push('commit'),
    rollback: async () => events.push('rollback'),
    release: () => events.push('release')
  });
  pool.execute = async (query, values) => {
    if (query.includes('FROM billings b') && query.includes('WHERE b.id = ?')) {
      assert.deepEqual(values, [42]);
      return [[{ id: 42, tack_order_id: 7 }]];
    }
    throw new Error(`Unexpected pool billing query: ${query}`);
  };

  try {
    const result = await createBillingFromTackOrder(7);
    assert.equal(result.created, false);
    assert.equal(result.bill.id, 42);
    assert.deepEqual(events, ['begin', 'commit', 'release']);
  } finally {
    pool.getConnection = originalGetConnection;
    pool.execute = originalExecute;
  }
});

test('take-order bills cannot be created before the order is ready', async () => {
  const originalGetConnection = pool.getConnection;
  const events = [];
  pool.getConnection = async () => ({
    beginTransaction: async () => events.push('begin'),
    execute: async (query) => {
      if (query.includes('FROM tack_orders')) return [[{ id: 7, order_status: 'Confirmed' }]];
      if (query.includes('FROM billings WHERE tack_order_id')) return [[]];
      if (query.includes('FROM loan_customers')) return [[{ user_id: 17 }]];
      throw new Error(`Unexpected take-order billing query: ${query}`);
    },
    commit: async () => events.push('commit'),
    rollback: async () => events.push('rollback'),
    release: () => events.push('release')
  });

  try {
    await assert.rejects(createBillingFromTackOrder(7), {
      code: 'TACK_ORDER_NOT_READY'
    });
    assert.deepEqual(events, ['begin', 'rollback', 'release']);
  } finally {
    pool.getConnection = originalGetConnection;
  }
});
