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
    COALESCE(payments.interest_amount, 0) AS interest_amount,
    payments.last_payment_date,
    DATEDIFF(CURRENT_DATE(), l.maturity_date) AS overdue_days
  FROM loans l
  JOIN loan_customers c ON c.id = l.customer_id
  LEFT JOIN (
    SELECT loan_id, SUM(payment_amount) AS paid_amount,
      SUM(interest_paid) AS interest_amount, MAX(renewal_date) AS last_payment_date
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
    outstanding_amount: completed ? 0 : preview ? preview.total_due : principal,
    paid_amount: Number(row.paid_amount),
    interest_amount: Number(row.interest_amount),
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
      COALESCE(SUM(COALESCE(l.outstanding_principal, l.principal_amount)), 0) AS outstanding_amount,
      COALESCE(SUM(COALESCE(payments.interest_amount, 0)), 0) AS interest_amount
     FROM loans l
     JOIN loan_customers c ON c.id = l.customer_id
     LEFT JOIN (
       SELECT loan_id, SUM(payment_amount) AS paid_amount, SUM(interest_paid) AS interest_amount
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

module.exports = { getBillingReport, getLoanReport };
