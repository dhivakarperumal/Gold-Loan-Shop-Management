const { pool } = require('../config/db');
const { generateInvoiceNumber } = require('./codeGenerationModule');
const { insertTransaction } = require('./fundModule');
const { addDateRangeCondition } = require('../utils/dateRange');
const AUTO_COLLECT_MIGRATION_KEY = 'mark-existing-bills-collected-v1';
const TAKE_ORDER_ADVANCE_BALANCE_MIGRATION_KEY = 'repair-take-order-advance-balances-v1';

async function initializeBillingModule() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS billings (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      user_id INT UNSIGNED NULL,
      invoice_no VARCHAR(50) NOT NULL UNIQUE,
      customers JSON NOT NULL,
      products JSON NOT NULL,
      exchanges JSON NOT NULL,
      payment_type ENUM('FULL_PAYMENT', 'EXCHANGE_GOLD') NOT NULL,
      payment_method VARCHAR(40) NOT NULL DEFAULT 'Not specified',
      tax_mode ENUM('exclusive', 'inclusive') NOT NULL DEFAULT 'exclusive',
      sub_total DECIMAL(12,2) NOT NULL,
      discount_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      gst_amount DECIMAL(12,2) NOT NULL,
      total_amount DECIMAL(12,2) NOT NULL,
      cash_refund_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      tack_order_id BIGINT UNSIGNED NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_billings_tack_order_id (tack_order_id)
    )
  `);
  const [userIdColumns] = await pool.query("SHOW COLUMNS FROM billings LIKE 'user_id'");
  if (userIdColumns.length === 0) {
    await pool.query('ALTER TABLE billings ADD COLUMN user_id INT UNSIGNED NULL AFTER id');
  }
  const [userIdIndexes] = await pool.query("SHOW INDEX FROM billings WHERE Key_name = 'idx_billings_user_id'");
  if (userIdIndexes.length === 0) {
    await pool.query('CREATE INDEX idx_billings_user_id ON billings (user_id)');
  }
  await pool.query(`
    UPDATE billings b
    JOIN loan_customers lc
      ON lc.mobile = JSON_UNQUOTE(JSON_EXTRACT(b.customers, '$[0].phone'))
    SET b.user_id = lc.user_id
    WHERE b.user_id IS NULL AND lc.user_id IS NOT NULL
  `);
  const [discountColumns] = await pool.query("SHOW COLUMNS FROM billings LIKE 'discount_amount'");
  if (discountColumns.length === 0) {
    await pool.query('ALTER TABLE billings ADD COLUMN discount_amount DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER sub_total');
  }
  const [paidColumns] = await pool.query("SHOW COLUMNS FROM billings LIKE 'paid_amount'");
  if (paidColumns.length === 0) {
    await pool.query('ALTER TABLE billings ADD COLUMN paid_amount DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER total_amount');
  }
  const [balanceColumns] = await pool.query("SHOW COLUMNS FROM billings LIKE 'balance_due'");
  if (balanceColumns.length === 0) {
    await pool.query('ALTER TABLE billings ADD COLUMN balance_due DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER paid_amount');
    await pool.query('UPDATE billings SET balance_due = total_amount');
  }
  const [cashRefundColumns] = await pool.query("SHOW COLUMNS FROM billings LIKE 'cash_refund_amount'");
  if (cashRefundColumns.length === 0) {
    await pool.query('ALTER TABLE billings ADD COLUMN cash_refund_amount DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER balance_due');
  }
  const [tackOrderIdColumns] = await pool.query("SHOW COLUMNS FROM billings LIKE 'tack_order_id'");
  if (tackOrderIdColumns.length === 0) {
    await pool.query('ALTER TABLE billings ADD COLUMN tack_order_id BIGINT UNSIGNED NULL AFTER balance_due');
  }
  const [tackOrderIdIndexes] = await pool.query("SHOW INDEX FROM billings WHERE Key_name = 'idx_billings_tack_order_id'");
  if (tackOrderIdIndexes.length === 0) {
    await pool.query('CREATE INDEX idx_billings_tack_order_id ON billings (tack_order_id)');
  }
  const [paymentMethodColumns] = await pool.query("SHOW COLUMNS FROM billings LIKE 'payment_method'");
  if (paymentMethodColumns.length === 0) {
    await pool.query("ALTER TABLE billings ADD COLUMN payment_method VARCHAR(40) NOT NULL DEFAULT 'Not specified' AFTER payment_type");
  }
  const [taxModeColumns] = await pool.query("SHOW COLUMNS FROM billings LIKE 'tax_mode'");
  if (taxModeColumns.length === 0) {
    await pool.query("ALTER TABLE billings ADD COLUMN tax_mode ENUM('exclusive', 'inclusive') NOT NULL DEFAULT 'exclusive' AFTER payment_method");
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS billing_payments (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      billing_id BIGINT UNSIGNED NOT NULL,
      account_id BIGINT UNSIGNED NOT NULL,
      payment_kind ENUM('PAYMENT', 'REFUND') NOT NULL,
      amount DECIMAL(12,2) NOT NULL,
      payment_method VARCHAR(40) NOT NULL,
      reference_number VARCHAR(100) NULL,
      payment_date DATETIME NOT NULL,
      idempotency_key VARCHAR(150) NOT NULL,
      created_by BIGINT UNSIGNED NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_billing_payments_bill FOREIGN KEY (billing_id)
        REFERENCES billings(id) ON DELETE RESTRICT,
      CONSTRAINT fk_billing_payments_account FOREIGN KEY (account_id)
        REFERENCES fund_accounts(id) ON DELETE RESTRICT,
      UNIQUE KEY uq_billing_payment_idempotency (idempotency_key),
      INDEX idx_billing_payments_bill (billing_id, payment_date, id)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS billing_follow_ups (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      billing_id BIGINT UNSIGNED NOT NULL,
      follow_up_date DATE NOT NULL,
      follow_up_time TIME NULL,
      note VARCHAR(1000) NULL,
      status ENUM('Pending', 'Completed', 'Cancelled') NOT NULL DEFAULT 'Pending',
      created_by BIGINT UNSIGNED NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_billing_follow_ups_bill FOREIGN KEY (billing_id)
        REFERENCES billings(id) ON DELETE CASCADE,
      INDEX idx_billing_follow_ups_bill_date (billing_id, status, follow_up_date)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS billing_migrations (
      migration_key VARCHAR(100) NOT NULL PRIMARY KEY,
      applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await markExistingBillsCollectedOnce();
  await repairTakeOrderAdvanceBalancesOnce();
}

async function markExistingBillsCollectedOnce() {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [migration] = await connection.execute(
      'INSERT IGNORE INTO billing_migrations (migration_key) VALUES (?)',
      [AUTO_COLLECT_MIGRATION_KEY]
    );
    if (migration.affectedRows === 1) {
      await connection.execute(
        'UPDATE billings SET paid_amount = total_amount, balance_due = 0 WHERE balance_due > 0 OR paid_amount < total_amount'
      );
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function repairTakeOrderAdvanceBalancesOnce() {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [migration] = await connection.execute(
      'INSERT IGNORE INTO billing_migrations (migration_key) VALUES (?)',
      [TAKE_ORDER_ADVANCE_BALANCE_MIGRATION_KEY]
    );
    if (migration.affectedRows === 1) {
      await connection.execute(`
        UPDATE billings b
        JOIN tack_orders t ON t.id = b.tack_order_id
        SET b.paid_amount = LEAST(GREATEST(t.advance_amount, 0), b.total_amount),
            b.balance_due = GREATEST(
              b.total_amount - LEAST(GREATEST(t.advance_amount, 0), b.total_amount),
              0
            )
        WHERE b.payment_type = 'FULL_PAYMENT'
          AND NOT EXISTS (
            SELECT 1 FROM billing_payments bp WHERE bp.billing_id = b.id
          )
      `);
      await connection.execute(`
        UPDATE tack_orders t
        JOIN billings b ON b.tack_order_id = t.id
        SET t.paid_amount = b.paid_amount,
            t.balance_due = b.balance_due,
            t.payment_status = CASE
              WHEN b.balance_due <= 0 THEN 'Paid'
              WHEN b.paid_amount > 0 THEN 'Partial'
              ELSE 'Pending'
            END
        WHERE b.payment_type = 'FULL_PAYMENT'
          AND NOT EXISTS (
            SELECT 1 FROM billing_payments bp WHERE bp.billing_id = b.id
          )
      `);
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

function normalizeBillingAmounts(row) {
  const totalAmount = Math.max(0, Number(row.total_amount) || 0);
  const paidAmount = Math.max(0, Math.min(Number(row.paid_amount) || 0, totalAmount));
  const balanceDue = Math.round((totalAmount - paidAmount + Number.EPSILON) * 100) / 100;
  return {
    ...row,
    total_amount: totalAmount,
    paid_amount: paidAmount,
    balance_due: balanceDue,
    cash_refund_amount: Math.max(0, Math.round((Number(row.cash_refund_amount) || 0) * 100) / 100)
  };
}

async function listBillings(dateRange = {}) {
  const conditions = [];
  const values = [];
  addDateRangeCondition(conditions, values, 'b.created_at', dateRange);
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const [rows] = await pool.execute(`
    SELECT b.id, b.user_id, b.invoice_no, b.customers, b.products, b.exchanges, b.payment_type,
      b.payment_method, b.tax_mode, b.sub_total, b.discount_amount, b.gst_amount,
      b.total_amount, b.paid_amount, b.balance_due, b.cash_refund_amount, b.created_at, b.tack_order_id,
      t.order_no AS tack_order_no
    FROM billings b
    LEFT JOIN tack_orders t ON t.id = b.tack_order_id
    ${where}
    ORDER BY b.created_at DESC, b.id DESC
  `, values);
  return rows.map(normalizeBillingAmounts);
}

async function getBillingById(id) {
  const [rows] = await pool.execute(
    `SELECT b.id, b.user_id, b.invoice_no, b.customers, b.products, b.exchanges, b.payment_type,
      b.payment_method, b.tax_mode, b.sub_total, b.discount_amount, b.gst_amount,
      b.total_amount, b.paid_amount, b.balance_due, b.cash_refund_amount, b.created_at, b.tack_order_id,
      t.order_no AS tack_order_no
     FROM billings b
     LEFT JOIN tack_orders t ON t.id = b.tack_order_id
     WHERE b.id = ?`,
    [id]
  );
  return rows[0] ? normalizeBillingAmounts(rows[0]) : null;
}

async function listBillingFollowUps(billingId) {
  const [rows] = await pool.execute(
    `SELECT id, billing_id, follow_up_date, follow_up_time, note, status, created_at, updated_at
     FROM billing_follow_ups
     WHERE billing_id = ?
     ORDER BY CASE status WHEN 'Pending' THEN 0 ELSE 1 END, follow_up_date ASC, id DESC`,
    [billingId]
  );
  return rows;
}

async function createBillingFollowUp(billingId, followUp) {
  const [result] = await pool.execute(
    `INSERT INTO billing_follow_ups
      (billing_id, follow_up_date, follow_up_time, note, created_by)
     VALUES (?, ?, ?, ?, ?)`,
    [billingId, followUp.follow_up_date, followUp.follow_up_time, followUp.note, followUp.created_by]
  );
  const [rows] = await pool.execute(
    `SELECT id, billing_id, follow_up_date, follow_up_time, note, status, created_at, updated_at
     FROM billing_follow_ups WHERE id = ?`,
    [result.insertId]
  );
  return rows[0];
}

async function updateBillingFollowUpStatus(billingId, followUpId, status) {
  await pool.execute(
    'UPDATE billing_follow_ups SET status = ? WHERE billing_id = ? AND id = ?',
    [status, billingId, followUpId]
  );
  const [rows] = await pool.execute(
    `SELECT id, billing_id, follow_up_date, follow_up_time, note, status, created_at, updated_at
     FROM billing_follow_ups WHERE billing_id = ? AND id = ?`,
    [billingId, followUpId]
  );
  return rows[0] || null;
}

async function findBillingUserId(connection, customers) {
  const phone = Array.isArray(customers)
    ? customers.map((customer) => String(customer?.phone || '').trim()).find(Boolean)
    : '';
  if (!phone) return null;
  const [rows] = await connection.execute(
    'SELECT user_id FROM loan_customers WHERE mobile = ? AND user_id IS NOT NULL LIMIT 1',
    [phone]
  );
  return rows[0]?.user_id ?? null;
}

async function getBillingProductsByIds(productIds) {
  if (productIds.length === 0) return [];
  const placeholders = productIds.map(() => '?').join(', ');
  const [rows] = await pool.execute(
    `SELECT id, name, category, metal_type, purity, gross_weight, net_gold_weight,
      making_charge_type, making_charge, wastage_type, wastage, stone_weight, stone_charges,
      other_charges, gst_rate, price_includes_gst, gold_rate_per_gram, gold_value, mrp,
      offer, offer_type, fixed_discount_amount, offer_price, applied_discount, tax_amount,
      final_selling_price, status
     FROM products
     WHERE id IN (${placeholders})`,
    productIds
  );
  return rows;
}

async function createBilling(billing) {
  const userId = await findBillingUserId(pool, billing.customers);
  const [result] = await pool.execute(
    `INSERT INTO billings
      (invoice_no, customers, products, exchanges, payment_type, payment_method, tax_mode, sub_total, discount_amount, gst_amount, total_amount, paid_amount, balance_due, cash_refund_amount, user_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      billing.invoice_no,
      JSON.stringify(billing.customers),
      JSON.stringify(billing.products),
      JSON.stringify(billing.exchanges),
      billing.payment_type,
      billing.payment_method || 'Cash',
      billing.tax_mode || 'exclusive',
      billing.sub_total,
      billing.discount_amount,
      billing.gst_amount,
      billing.total_amount,
      billing.paid_amount == null ? billing.total_amount : billing.paid_amount,
      billing.balance_due == null ? 0 : billing.balance_due,
      billing.cash_refund_amount || 0,
      userId
    ]
  );
  return getBillingById(result.insertId);
}

function storedJSON(value) {
  return typeof value === 'string' ? JSON.parse(value) : value;
}

function orderBillingError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function billingFromTackOrder(order, billingOptions = {}) {
  const customer = storedJSON(order.customer);
  const items = storedJSON(order.items);
  const paymentType = billingOptions.payment_type || 'FULL_PAYMENT';
  const exchanges = billingOptions.exchanges || [];
  if (!customer || typeof customer !== 'object' || Array.isArray(customer)
    || !Array.isArray(items) || items.length < 1 || items.length > 100
    || !['FULL_PAYMENT', 'EXCHANGE_GOLD'].includes(paymentType)
    || !Array.isArray(exchanges) || exchanges.length > 100
    || exchanges.some((exchange) => !exchange || typeof exchange !== 'object' || Array.isArray(exchange))
    || (paymentType === 'FULL_PAYMENT' && exchanges.length > 0)
    || (paymentType === 'EXCHANGE_GOLD' && exchanges.length === 0)) {
    throw orderBillingError('TACK_ORDER_BILL_DATA_INVALID', 'Take order details are incomplete.');
  }
  const name = typeof customer.name === 'string' ? customer.name.trim() : '';
  const phone = typeof customer.phone === 'string' ? customer.phone.trim() : '';
  if (!name || !phone) {
    throw orderBillingError('TACK_ORDER_BILL_DATA_INVALID', 'Take order customer details are incomplete.');
  }
  const address = [
    customer.address,
    [customer.city, customer.district, customer.state, customer.pincode].filter(Boolean).join(', ')
  ].filter(Boolean).join(', ');
  const products = items.map((item) => {
    const productId = Number(item.product_id);
    const quantity = Number(item.quantity);
    const price = item.total_price == null
      ? Number(item.price) * quantity
      : Number(item.total_price);
    if (!Number.isSafeInteger(productId) || productId < 1 || !Number.isSafeInteger(quantity)
      || quantity < 1 || !Number.isFinite(price) || price < 0
      || typeof item.product_name !== 'string' || !item.product_name.trim()) {
      throw orderBillingError('TACK_ORDER_BILL_DATA_INVALID', 'Take order product details are incomplete.');
    }
    return {
      product_id: productId,
      product_name: item.product_name.trim(),
      category: item.category || 'Product',
      purity: item.purity || '',
      gross_weight: item.gross_weight ?? null,
      net_gold_weight: item.net_gold_weight ?? null,
      making_charge_type: item.making_charge_type || '',
      making_charge: item.making_charge ?? null,
      rate_per_gram: item.rate_per_gram ?? null,
      rate_unit: 'gram',
      gold_value: item.gold_value ?? null,
      mrp: item.mrp ?? null,
      offer_type: item.offer_type || 'None',
      offer_price: item.offer_price ?? null,
      discount_amount: item.discount_amount ?? 0,
      tax_amount: item.tax_amount ?? 0,
      images: item.image ? [item.image] : [],
      quantity,
      price
    };
  });
  const subTotal = Number(order.sub_total);
  const discountAmount = Number(order.discount_amount);
  const gstAmount = Number(order.gst_amount);
  const totalAmount = Number(order.total_amount);
  const advancePaid = Number(order.advance_amount);
  const lineTotal = Math.round((products.reduce((sum, product) => sum + product.price, 0) + Number.EPSILON) * 100) / 100;
  const expectedTotal = Math.round((subTotal - discountAmount + gstAmount + Number.EPSILON) * 100) / 100;
  if (![subTotal, discountAmount, gstAmount, totalAmount, advancePaid].every(Number.isFinite)
    || [subTotal, discountAmount, gstAmount, totalAmount, advancePaid].some((value) => value < 0)
    || Math.abs(lineTotal - subTotal) > 0.01 || Math.abs(expectedTotal - totalAmount) > 0.01
    || advancePaid > totalAmount) {
    throw orderBillingError('TACK_ORDER_BILL_DATA_INVALID', 'Take order totals are invalid.');
  }
  const exchangeCredit = Math.round((exchanges.reduce((sum, exchange) => {
    const credit = Number(exchange.credit_amount);
    if (!Number.isFinite(credit) || credit < 0) {
      throw orderBillingError('TACK_ORDER_BILL_DATA_INVALID', 'Take order exchange details are invalid.');
    }
    return sum + credit;
  }, 0) + Number.EPSILON) * 100) / 100;
  let billedGst = gstAmount;
  let billedTotal = totalAmount;
  if (paymentType === 'EXCHANGE_GOLD') {
    const taxableSubtotal = subTotal - discountAmount;
    if (exchangeCredit <= 0 || exchangeCredit > taxableSubtotal) {
      throw orderBillingError('TACK_ORDER_BILL_DATA_INVALID', 'Exchange credit cannot exceed the discounted product subtotal.');
    }
    const gstRate = order.gst_included ? Number(order.gst_rate) : 0;
    if (!Number.isFinite(gstRate) || gstRate < 0 || gstRate > 100) {
      throw orderBillingError('TACK_ORDER_BILL_DATA_INVALID', 'Take order GST details are invalid.');
    }
    const adjustedSubtotal = taxableSubtotal - exchangeCredit;
    billedGst = Math.round((adjustedSubtotal * gstRate / 100 + Number.EPSILON) * 100) / 100;
    billedTotal = Math.round((adjustedSubtotal + billedGst + Number.EPSILON) * 100) / 100;
    if (advancePaid > billedTotal) {
      throw orderBillingError('TACK_ORDER_BILL_DATA_INVALID', 'Exchange credit cannot exceed the remaining balance after the advance.');
    }
  }
  const collectedAmount = Number(billingOptions?.collected_amount ?? 0);
  if (!Number.isFinite(collectedAmount) || collectedAmount < 0 || collectedAmount > 9999999999.99) {
    throw orderBillingError('TACK_ORDER_BILL_DATA_INVALID', 'Collected amount must be a valid non-negative amount.');
  }
  const remainingBeforeCollection = Math.max(0, billedTotal - advancePaid);
  const roundedCollectedAmount = billingOptions?.collect_remaining === true
    ? Math.round((remainingBeforeCollection + Number.EPSILON) * 100) / 100
    : Math.round((collectedAmount + Number.EPSILON) * 100) / 100;
  if (roundedCollectedAmount > remainingBeforeCollection) {
    throw orderBillingError('TACK_ORDER_BILL_DATA_INVALID', 'Collected amount cannot exceed the remaining balance after the advance.');
  }
  const paidAmount = Math.round((advancePaid + roundedCollectedAmount + Number.EPSILON) * 100) / 100;
  const balanceDue = Math.max(
    0,
    Math.round((billedTotal - paidAmount + Number.EPSILON) * 100) / 100
  );
  return {
    customers: [{
      name,
      phone,
      email: customer.email || '',
      address
    }],
    products,
    exchanges,
    payment_type: paymentType,
    payment_method: billingOptions?.payment_method || (roundedCollectedAmount > 0 ? 'Cash' : 'Not specified'),
    sub_total: subTotal,
    discount_amount: discountAmount,
    gst_amount: billedGst,
    total_amount: billedTotal,
    paid_amount: paidAmount,
    balance_due: balanceDue
  };
}

async function createBillingFromTackOrder(orderId, billingOptions) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [orders] = await connection.execute(
      'SELECT id, order_status, customer, items, sub_total, gst_included, gst_rate, discount_amount, gst_amount, total_amount, advance_amount FROM tack_orders WHERE id = ? FOR UPDATE',
      [orderId]
    );
    if (!orders.length) {
      throw orderBillingError('TACK_ORDER_NOT_FOUND', 'Take order not found.');
    }
    const order = orders[0];
    const [existingBills] = await connection.execute(
      'SELECT id FROM billings WHERE tack_order_id = ? FOR UPDATE',
      [orderId]
    );
    if (existingBills.length) {
      await connection.commit();
      return { bill: await getBillingById(existingBills[0].id), created: false };
    }
    if (order.order_status !== 'Ready') {
      throw orderBillingError('TACK_ORDER_NOT_READY', 'Mark the take order Ready before creating its bill.');
    }
    const billing = billingFromTackOrder(order, billingOptions);
    billing.invoice_no = await generateInvoiceNumber(connection);
    const userId = await findBillingUserId(connection, billing.customers);
    const [result] = await connection.execute(
      `INSERT INTO billings
       (invoice_no, customers, products, exchanges, payment_type, payment_method, sub_total,
        discount_amount, gst_amount, total_amount, paid_amount, balance_due, tack_order_id, user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        billing.invoice_no,
        JSON.stringify(billing.customers),
        JSON.stringify(billing.products),
        JSON.stringify(billing.exchanges),
        billing.payment_type,
        billing.payment_method,
        billing.sub_total,
        billing.discount_amount,
        billing.gst_amount,
        billing.total_amount,
        billing.paid_amount,
        billing.balance_due,
        orderId,
        userId
      ]
    );
    const paymentStatus = billing.balance_due <= 0
      ? 'Paid'
      : billing.paid_amount > 0 ? 'Partial' : 'Pending';
    const [updateResult] = await connection.execute(
      `UPDATE tack_orders
       SET order_status = 'Bill Completed',
          paid_amount = ?,
          balance_due = ?,
          payment_status = ?
       WHERE id = ? AND order_status = 'Ready'`,
      [billing.paid_amount, billing.balance_due, paymentStatus, orderId]
    );
    if (updateResult.affectedRows !== 1) {
      throw orderBillingError('TACK_ORDER_NOT_READY', 'The take order status changed before its bill was created.');
    }
    await connection.commit();
    return { bill: await getBillingById(result.insertId), created: true };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function updateBilling(id, billing) {
  const userId = await findBillingUserId(pool, billing.customers);
  await pool.execute(
    `UPDATE billings
     SET customers = ?, products = ?, exchanges = ?, payment_type = ?, payment_method = ?,
       tax_mode = ?, sub_total = ?, discount_amount = ?, gst_amount = ?, total_amount = ?,
         paid_amount = ?, balance_due = ?, cash_refund_amount = ?, user_id = ?
     WHERE id = ?`,
    [
      JSON.stringify(billing.customers),
      JSON.stringify(billing.products),
      JSON.stringify(billing.exchanges),
      billing.payment_type,
      billing.payment_method || 'Cash',
      billing.tax_mode || 'exclusive',
      billing.sub_total,
      billing.discount_amount,
      billing.gst_amount,
      billing.total_amount,
      billing.paid_amount,
      billing.balance_due,
      billing.cash_refund_amount || 0,
      userId,
      id
    ]
  );
  return getBillingById(id);
}

async function recordBillingPayment(id, payment) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [bills] = await connection.execute(
      'SELECT id, invoice_no, customers, total_amount, paid_amount, tack_order_id FROM billings WHERE id = ? FOR UPDATE',
      [id]
    );
    if (!bills.length) {
      const error = new Error('Bill not found');
      error.code = 'BILL_NOT_FOUND';
      throw error;
    }
    const [accounts] = await connection.execute(
      'SELECT id, is_active FROM fund_accounts WHERE id = ? FOR UPDATE',
      [payment.account_id]
    );
    if (!accounts.length || !accounts[0].is_active) {
      const error = new Error('Select an active fund account');
      error.code = 'FUND_ACCOUNT_NOT_FOUND';
      throw error;
    }
    const bill = bills[0];
    const currentPaid = Number(bill.paid_amount);
    if (payment.payment_kind === 'REFUND' && Number(payment.amount) > currentPaid) {
      const error = new Error('Refund cannot exceed the amount collected for this bill');
      error.code = 'REFUND_EXCEEDS_PAID';
      throw error;
    }
    if (payment.payment_kind === 'PAYMENT'
      && Number(payment.amount) > Number(bill.total_amount) - currentPaid) {
      const error = new Error('Payment cannot exceed the remaining bill balance');
      error.code = 'PAYMENT_EXCEEDS_BALANCE';
      throw error;
    }
    if (payment.payment_kind === 'REFUND') {
      const [balanceRows] = await connection.execute(
        `SELECT a.opening_balance + COALESCE(SUM(CASE
          WHEN t.status = 'POSTED' AND t.transaction_type IN ('FUND_ADDED', 'CREDIT', 'TRANSFER_IN') THEN t.amount
          WHEN t.status = 'POSTED' AND t.transaction_type IN ('DEBIT', 'TRANSFER_OUT') THEN -t.amount ELSE 0
        END), 0) AS balance
         FROM fund_accounts a LEFT JOIN fund_transactions t ON t.account_id = a.id
         WHERE a.id = ? GROUP BY a.id`,
        [payment.account_id]
      );
      if (Number(balanceRows[0].balance) < Number(payment.amount)) {
        const error = new Error('The selected account does not have enough available funds for this refund');
        error.code = 'INSUFFICIENT_FUNDS';
        throw error;
      }
    }
    await connection.execute(
      `INSERT INTO billing_payments
        (billing_id, account_id, payment_kind, amount, payment_method, reference_number,
         payment_date, idempotency_key, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id, payment.account_id, payment.payment_kind, payment.amount, payment.payment_method,
        payment.reference_number || null, payment.payment_date, payment.idempotency_key,
        payment.created_by || null
      ]
    );
    const customerData = typeof bill.customers === 'string' ? JSON.parse(bill.customers) : bill.customers;
    const customerName = Array.isArray(customerData) ? customerData.map((customer) => customer.name).join(', ') : '';
    await insertTransaction(connection, {
      account_id: payment.account_id,
      transaction_type: payment.payment_kind === 'PAYMENT' ? 'CREDIT' : 'DEBIT',
      category: payment.payment_kind === 'PAYMENT' ? 'Gold Sales Billing Collection' : 'Customer Refund',
      transaction_date: payment.payment_date,
      amount: payment.amount,
      party_name: customerName,
      related_reference: bill.invoice_no,
      payment_method: payment.payment_method,
      reference_number: payment.reference_number,
      description: payment.payment_kind === 'PAYMENT' ? 'Billing collection' : 'Refund against original bill',
      idempotency_key: payment.idempotency_key,
      created_by: payment.created_by
    });
    const paidAmount = currentPaid + (payment.payment_kind === 'PAYMENT' ? Number(payment.amount) : -Number(payment.amount));
    const balanceDue = Math.max(
      0,
      Math.round((Number(bill.total_amount) - paidAmount + Number.EPSILON) * 100) / 100
    );
    await connection.execute(
      'UPDATE billings SET paid_amount = ?, balance_due = GREATEST(total_amount - ?, 0) WHERE id = ?',
      [paidAmount.toFixed(2), paidAmount.toFixed(2), id]
    );
    if (bill.tack_order_id != null) {
      const paymentStatus = balanceDue <= 0 ? 'Paid' : paidAmount > 0 ? 'Partial' : 'Pending';
      await connection.execute(
        'UPDATE tack_orders SET paid_amount = ?, balance_due = ?, payment_status = ? WHERE id = ?',
        [paidAmount.toFixed(2), balanceDue.toFixed(2), paymentStatus, bill.tack_order_id]
      );
    }
    await connection.commit();
    return getBillingById(id);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function deleteBilling(id) {
  const [result] = await pool.execute('DELETE FROM billings WHERE id = ? AND tack_order_id IS NULL', [id]);
  if (result.affectedRows === 0) {
    const [bills] = await pool.execute('SELECT id, tack_order_id FROM billings WHERE id = ?', [id]);
    if (bills[0]?.tack_order_id != null) {
      throw orderBillingError('TACK_ORDER_BILL_PROTECTED', 'A bill created from a take order cannot be deleted.');
    }
  }
  return result.affectedRows > 0;
}

module.exports = {
  createBilling,
  createBillingFromTackOrder,
  deleteBilling,
  getBillingById,
  getBillingProductsByIds,
  createBillingFollowUp,
  initializeBillingModule,
  listBillingFollowUps,
  listBillings,
  markExistingBillsCollectedOnce,
  repairTakeOrderAdvanceBalancesOnce,
  recordBillingPayment,
  updateBillingFollowUpStatus,
  updateBilling
};
