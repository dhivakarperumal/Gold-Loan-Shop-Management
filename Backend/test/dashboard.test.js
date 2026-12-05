const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const { getDashboardData } = require('../src/modules/dashboardModule');

test('dashboard today collection combines billing and loan payments', async () => {
  const originalExecute = pool.execute;
  const originalQuery = pool.query;
  let todayCollectionQuery = '';

  pool.execute = async (query) => {
    if (query.includes('SELECT COUNT(*) AS total_loans')) return [[{ total_loans: 0 }]];
    if (query.includes('GROUP BY l.loan_status')) return [[]];
    if (query.includes('FROM loans l')) return [[]];
    if (query.includes('FROM users')) return [[{ total_users: 0 }]];
    if (query.includes('AS total_products')) return [[{ total_products: 0, low_stock_products: 0 }]];
    if (query.includes('AS total_categories')) return [[{ total_categories: 0 }]];
    if (query.includes('FROM products')) return [[]];
    throw new Error(`Unexpected dashboard query: ${query}`);
  };
  pool.query = async (query) => {
    if (query.includes('FROM gold_rates')) return [[]];
    if (query.includes('FROM categories')) return [[{ total_categories: 0 }]];
    if (query.includes('total_gold_stock_value')) return [[{ total_gold_stock_value: 0 }]];
    if (query.includes('FROM loan_renewals')) {
      todayCollectionQuery = query;
      return [[{ loan_collection: '1250.00', billing_collection: '375.00' }]];
    }
    if (query.includes('AS revenue')) return [[]];
    throw new Error(`Unexpected dashboard query: ${query}`);
  };

  try {
    const data = await getDashboardData();
    const collection = data.stats.find((stat) => stat.id === 'today_collection');

    assert.equal(collection.value, '₹ 1,625');
    assert.equal(collection.billing_collection, 375);
    assert.equal(collection.loan_collection, 1250);
    assert.match(todayCollectionQuery, /renewal_date = CURDATE\(\)/);
    assert.match(todayCollectionQuery, /FROM billing_payments/);
    assert.match(todayCollectionQuery, /b\.paid_amount - COALESCE\(bp\.payment_total, 0\) \+ COALESCE\(bp\.refund_total, 0\)/);
    assert.match(todayCollectionQuery, /- COALESCE\(t\.advance_amount, 0\)/);
    assert.match(todayCollectionQuery, /- COALESCE\(b\.cash_refund_amount, 0\)/);
  } finally {
    pool.execute = originalExecute;
    pool.query = originalQuery;
  }
});
