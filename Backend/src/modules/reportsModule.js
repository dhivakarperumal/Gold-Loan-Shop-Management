const { pool } = require('../config/db');
const { makeRenewalPreview } = require('./loanModule');

const LOAN_REPORT_TYPES = new Set(['all-loans', 'active-loans', 'pending-loans', 'overdue-loans', 'completed-loans']);

function addLikeFilter(conditions, values, fields, search) {
  if (!search) return;
  const pattern = `%${search}%`;
  conditions.push(`(${fields.map((field) => `${field} LIKE ?`).join(' OR ')})`);
  values.push(...fields.map(() => pattern));
}

function addDateFilter(conditions, values, column, filters) {
  if (filters.startDate) {
    conditions.push(`${column} >= ?`);
    values.push(filters.startDate);
  }
  if (filters.endDate) {
    conditions.push(`${column} < DATE_ADD(?, INTERVAL 1 DAY)`);
    values.push(filters.endDate);
  }
}

function loanConditions(type, filters) {
  const conditions = [];
  const values = [];
  addLikeFilter(conditions, values, [
    'c.full_name',
    'c.mobile',
    'l.loan_number',
    'CAST(l.id AS CHAR)'
  ], filters.search);
  addDateFilter(conditions, values, 'l.loan_date', filters);
  if (filters.status) {
    conditions.push('l.loan_status = ?');
    values.push(filters.status);
  }
  if (type === 'active-loans') conditions.push("l.loan_status = 'Active'");
  if (type === 'pending-loans') conditions.push("l.loan_status IN ('Pending', 'Processing')");
  if (type === 'overdue-loans') {
    conditions.push("l.loan_status IN ('Active', 'Suspended')");
    conditions.push('l.outstanding_principal > 0');
    conditions.push('l.maturity_date < CURRENT_DATE()');
  }
  if (type === 'completed-loans') {
    conditions.push("l.loan_status = 'Completed'");
    conditions.push("l.release_status = 'Released'");
    conditions.push('l.outstanding_principal = 0');
    conditions.push('EXISTS (SELECT 1 FROM loan_gold_releases lr WHERE lr.loan_id = l.id)');
  }
  return { where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', values };
}

const LOAN_SELECT = `
  SELECT l.*, c.full_name AS customer_name, c.mobile AS customer_mobile,
    l.maturity_date AS due_date, l.gold_released_at AS completion_date,
    COALESCE(payments.paid_amount, 0) AS paid_amount,
    COALESCE(payments.principal_paid, 0) AS principal_paid,
    COALESCE(payments.interest_amount, 0) AS interest_amount,
    COALESCE(payments.late_payment_fee, 0) AS late_payment_fee,
    payments.last_payment_date,
    DATEDIFF(CURRENT_DATE(), l.maturity_date) AS overdue_days
  FROM loans l
  JOIN loan_customers c ON c.id = l.customer_id
  LEFT JOIN (
    SELECT loan_id, SUM(payment_amount) AS paid_amount,
      SUM(principal_paid) AS principal_paid, SUM(interest_paid) AS interest_amount,
      SUM(late_payment_fee) AS late_payment_fee, MAX(renewal_date) AS last_payment_date
    FROM loan_renewals
    GROUP BY loan_id
  ) payments ON payments.loan_id = l.id`;

function addCurrentLoanBalance(row, reportDate) {
  const principal = Number(row.outstanding_principal ?? row.principal_amount);
  const completed = row.loan_status === 'Completed'
    && row.release_status === 'Released'
    && principal === 0;
  const accruesInterest = ['Active', 'Suspended', 'Pending', 'Processing'].includes(row.loan_status);
  const preview = !completed && accruesInterest ? makeRenewalPreview(row, reportDate) : null;
  return {
    ...row,
    principal_amount: Number(row.principal_amount),
    outstanding_principal: Number(row.outstanding_principal ?? row.principal_amount),
    outstanding_amount: completed ? 0 : preview ? preview.total_due : principal,
    paid_amount: Number(row.paid_amount),
    principal_paid: Number(row.principal_paid),
    interest_amount: Number(row.interest_amount),
    late_payment_fee: Number(row.late_payment_fee),
    overdue_days: Number(row.overdue_days)
  };
}

async function getLoanReport(type, filters) {
  if (!LOAN_REPORT_TYPES.has(type)) {
    throw new Error('Unsupported loan report type');
  }
  const { where, values } = loanConditions(type, filters);
  const offset = (filters.page - 1) * filters.limit;
  const [rows] = await pool.execute(
    `${LOAN_SELECT} ${where}
     ORDER BY l.loan_date DESC, l.id DESC
     LIMIT ? OFFSET ?`,
    [...values, filters.limit, offset]
  );
  const [summaryRows] = await pool.execute(`${LOAN_SELECT} ${where}`, values);
  const [[summary]] = await pool.execute(
    `SELECT COUNT(*) AS loan_count,
      COALESCE(SUM(l.principal_amount), 0) AS loan_amount,
      COALESCE(SUM(COALESCE(payments.paid_amount, 0)), 0) AS paid_amount,
      COALESCE(SUM(COALESCE(payments.principal_paid, 0)), 0) AS principal_paid,
      COALESCE(SUM(COALESCE(l.outstanding_principal, l.principal_amount)), 0) AS outstanding_amount,
      COALESCE(SUM(COALESCE(payments.interest_amount, 0)), 0) AS interest_amount,
      COALESCE(SUM(COALESCE(payments.late_payment_fee, 0)), 0) AS late_payment_fee
     FROM loans l
     JOIN loan_customers c ON c.id = l.customer_id
     LEFT JOIN (
       SELECT loan_id, SUM(payment_amount) AS paid_amount,
         SUM(principal_paid) AS principal_paid, SUM(interest_paid) AS interest_amount,
         SUM(late_payment_fee) AS late_payment_fee
       FROM loan_renewals GROUP BY loan_id
     ) payments ON payments.loan_id = l.id
     ${where}`,
    values
  );
  const [[dateRow]] = await pool.query("SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS report_date");
  const calculatedSummaryRows = summaryRows.map((row) => addCurrentLoanBalance(row, dateRow.report_date));
  summary.outstanding_amount = calculatedSummaryRows.reduce((total, row) => total + row.outstanding_amount, 0);
  return {
    rows: rows.map((row) => addCurrentLoanBalance(row, dateRow.report_date)),
    summary: Object.fromEntries(Object.entries(summary).map(([key, value]) => [key, Number(value)])),
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total: Number(summary.loan_count),
      totalPages: Math.max(1, Math.ceil(Number(summary.loan_count) / filters.limit))
    }
  };
}

function billingRowsSql() {
  return `SELECT p.id AS transaction_id, b.id AS bill_id, b.invoice_no AS bill_number,
      b.customers, p.payment_date AS report_date, p.payment_method,
      CASE WHEN p.payment_kind = 'REFUND' THEN -p.amount ELSE p.amount END AS payment_amount,
      CASE WHEN p.payment_kind = 'REFUND' THEN 'Refunded' ELSE 'Received' END AS payment_status,
      p.reference_number AS transaction_reference, b.total_amount, b.paid_amount, b.balance_due
    FROM billing_payments p
    JOIN billings b ON b.id = p.billing_id
    UNION ALL
    SELECT NULL AS transaction_id, b.id AS bill_id, b.invoice_no AS bill_number,
      b.customers, b.created_at AS report_date, NULL AS payment_method,
      b.balance_due AS payment_amount, 'Pending' AS payment_status,
      b.invoice_no AS transaction_reference, b.total_amount, b.paid_amount, b.balance_due
    FROM billings b WHERE b.balance_due > 0`;
}

function billingConditions(filters) {
  const conditions = [];
  const values = [];
  addLikeFilter(conditions, values, [
    'CAST(report_rows.customers AS CHAR)',
    'report_rows.bill_number',
    'CAST(report_rows.bill_id AS CHAR)',
    'report_rows.payment_method',
    'report_rows.transaction_reference'
  ], filters.search);
  addDateFilter(conditions, values, 'report_rows.report_date', filters);
  if (filters.status) {
    conditions.push('report_rows.payment_status = ?');
    values.push(filters.status);
  }
  if (filters.paymentMethod) {
    conditions.push('report_rows.payment_method = ?');
    values.push(filters.paymentMethod);
  }
  return { where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', values };
}

function normalizeBillingRow(row) {
  const customerRecords = typeof row.customers === 'string' ? JSON.parse(row.customers) : row.customers;
  const customers = Array.isArray(customerRecords) ? customerRecords : [];
  return {
    ...row,
    customer_name: customers.map((customer) => customer.name).filter(Boolean).join(', ') || '—',
    customer_mobile: customers.map((customer) => customer.phone).filter(Boolean).join(', ') || '—',
    payment_amount: Number(row.payment_amount),
    total_amount: Number(row.total_amount),
    paid_amount: Number(row.paid_amount),
    balance_due: Number(row.balance_due)
  };
}

function dealerConditions(filters) {
  const conditions = [];
  const values = [];
  addLikeFilter(conditions, values, [
    'd.dealer_code',
    'd.name',
    'd.contact_person',
    'd.phone',
    'd.email',
    'd.gstin'
  ], filters.search);
  addDateFilter(conditions, values, 'd.created_at', filters);
  if (filters.status) {
    conditions.push('d.status = ?');
    values.push(filters.status);
  }
  return { where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', values };
}

const DEALER_REPORT_FROM = `
  FROM dealers d
  JOIN dealer_categories c ON c.id = d.category_id
  LEFT JOIN (
    SELECT dealer_id, SUM(payable_delta) AS payable_balance,
      SUM(receivable_delta) AS receivable_balance
    FROM dealer_financial_ledger
    GROUP BY dealer_id
  ) financial ON financial.dealer_id = d.id
  LEFT JOIN (
    SELECT dealer_id,
      SUM(CASE WHEN document_type = 'invoice' THEN 1 ELSE 0 END) AS purchase_count,
      SUM(CASE WHEN document_type = 'invoice' THEN total ELSE 0 END) AS purchase_total,
      SUM(CASE WHEN document_type = 'invoice' THEN GREATEST(total - paid_amount, 0) ELSE 0 END) AS outstanding_amount,
      SUM(CASE WHEN document_type = 'invoice' AND due_date < CURRENT_DATE() AND total > paid_amount THEN 1 ELSE 0 END) AS overdue_invoice_count,
      SUM(CASE WHEN document_type = 'invoice' AND due_date < CURRENT_DATE() AND total > paid_amount THEN GREATEST(total - paid_amount, 0) ELSE 0 END) AS overdue_amount,
      MAX(CASE WHEN document_type = 'invoice' THEN document_date END) AS last_purchase_date
    FROM dealer_purchases
    GROUP BY dealer_id
  ) purchases ON purchases.dealer_id = d.id
  LEFT JOIN (
    SELECT p.dealer_id, COUNT(*) AS payment_count, SUM(p.amount) AS payment_total,
      MAX(p.payment_date) AS last_payment_date
    FROM dealer_payments p
    WHERE NOT EXISTS (
      SELECT 1 FROM dealer_payment_reversals r WHERE r.payment_id = p.id
    )
    GROUP BY p.dealer_id
  ) payments ON payments.dealer_id = d.id`;

function normalizeDealerReportRow(row) {
  return {
    ...row,
    id: Number(row.id),
    credit_limit: Number(row.credit_limit),
    payment_terms_days: Number(row.payment_terms_days),
    payable_balance: Number(row.payable_balance),
    receivable_balance: Number(row.receivable_balance),
    purchase_count: Number(row.purchase_count),
    purchase_total: Number(row.purchase_total),
    payment_count: Number(row.payment_count),
    payment_total: Number(row.payment_total),
    outstanding_amount: Number(row.outstanding_amount),
    overdue_invoice_count: Number(row.overdue_invoice_count),
    overdue_amount: Number(row.overdue_amount)
  };
}

async function getDealerReport(filters) {
  const { where, values } = dealerConditions(filters);
  const offset = (filters.page - 1) * filters.limit;
  const [rows] = await pool.execute(
    `SELECT d.id, d.dealer_code, d.name, c.name AS category_name,
       d.contact_person, d.phone, d.alternate_phone, d.email, d.gstin,
       d.opening_balance_side, d.credit_limit, d.payment_terms_days, d.status, d.notes,
       d.created_at, d.updated_at,
       COALESCE(financial.payable_balance, 0) AS payable_balance,
       COALESCE(financial.receivable_balance, 0) AS receivable_balance,
       COALESCE(purchases.purchase_count, 0) AS purchase_count,
       COALESCE(purchases.purchase_total, 0) AS purchase_total,
       COALESCE(payments.payment_count, 0) AS payment_count,
       COALESCE(payments.payment_total, 0) AS payment_total,
       COALESCE(purchases.outstanding_amount, 0) AS outstanding_amount,
       COALESCE(purchases.overdue_invoice_count, 0) AS overdue_invoice_count,
       COALESCE(purchases.overdue_amount, 0) AS overdue_amount,
       purchases.last_purchase_date, payments.last_payment_date
     ${DEALER_REPORT_FROM} ${where}
     ORDER BY d.created_at DESC, d.id DESC
     LIMIT ? OFFSET ?`,
    [...values, filters.limit, offset]
  );
  const [[summary]] = await pool.execute(
    `SELECT COUNT(*) AS dealer_count,
       COALESCE(SUM(d.status = 'Active'), 0) AS active_count,
       COALESCE(SUM(financial.payable_balance), 0) AS payable_balance,
       COALESCE(SUM(financial.receivable_balance), 0) AS receivable_balance,
       COALESCE(SUM(purchases.purchase_count), 0) AS purchase_count,
       COALESCE(SUM(purchases.purchase_total), 0) AS purchase_total,
       COALESCE(SUM(payments.payment_count), 0) AS payment_count,
       COALESCE(SUM(payments.payment_total), 0) AS payment_total,
       COALESCE(SUM(purchases.outstanding_amount), 0) AS outstanding_amount,
       COALESCE(SUM(purchases.overdue_invoice_count), 0) AS overdue_invoice_count,
       COALESCE(SUM(purchases.overdue_amount), 0) AS overdue_amount
     ${DEALER_REPORT_FROM} ${where}`,
    values
  );
  const total = Number(summary.dealer_count);
  return {
    rows: rows.map(normalizeDealerReportRow),
    summary: Object.fromEntries(Object.entries(summary).map(([key, value]) => [key, Number(value)])),
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / filters.limit))
    }
  };
}

async function getBillingReport(filters) {
  const source = billingRowsSql();
  const { where, values } = billingConditions(filters);
  const offset = (filters.page - 1) * filters.limit;
  const [rows] = await pool.execute(
    `SELECT report_rows.* FROM (${source}) report_rows
     ${where}
     ORDER BY report_rows.report_date DESC, report_rows.bill_id DESC, report_rows.transaction_id DESC
     LIMIT ? OFFSET ?`,
    [...values, filters.limit, offset]
  );
  const [[summary]] = await pool.execute(
    `SELECT COUNT(*) AS row_count, COUNT(DISTINCT report_rows.bill_id) AS bill_count,
      COALESCE(SUM(CASE WHEN report_rows.payment_status = 'Received' THEN report_rows.payment_amount
        WHEN report_rows.payment_status = 'Refunded' THEN report_rows.payment_amount ELSE 0 END), 0) AS payments_received,
      COALESCE(SUM(CASE WHEN report_rows.payment_status = 'Pending' THEN report_rows.payment_amount ELSE 0 END), 0) AS pending_payments
     FROM (${source}) report_rows ${where}`,
    values
  );
  const [billAmounts] = await pool.execute(
    `SELECT COALESCE(SUM(filtered_bills.total_amount), 0) AS billing_amount
     FROM (
       SELECT report_rows.bill_id, MAX(report_rows.total_amount) AS total_amount
       FROM (${source}) report_rows ${where}
       GROUP BY report_rows.bill_id
     ) filtered_bills`,
    values
  );
  const total = Number(summary.bill_count);
  return {
    rows: rows.map(normalizeBillingRow),
    summary: {
      bill_count: total,
      billing_amount: Number(billAmounts[0].billing_amount),
      payments_received: Number(summary.payments_received),
      pending_payments: Number(summary.pending_payments)
    },
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total: Number(summary.row_count),
      totalPages: Math.max(1, Math.ceil(Number(summary.row_count) / filters.limit))
    }
  };
}

module.exports = { dealerConditions, getBillingReport, getDealerReport, getLoanReport };
