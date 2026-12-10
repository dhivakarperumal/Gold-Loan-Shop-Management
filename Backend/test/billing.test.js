const assert = require('node:assert/strict');
const test = require('node:test');
const {
  mapSelectedProducts,
  normalizeBilling,
  normalizeBillingFollowUp
} = require('../src/controllers/billingController');

const billingInput = (overrides = {}) => ({
  customers: [{
    name: 'A Customer',
    phone: '9876543210',
    email: 'a@example.com',
    address: '12 Gold Street'
  }],
  products: [
    { product_name: 'Gold chain', category: 'Chain', purity: '22K', price: 10000 },
    { product_name: 'Gold ring', category: 'Ring', purity: '18K', price: 5000 }
  ],
  exchanges: [],
  payment_type: 'FULL_PAYMENT',
  ...overrides
});

const currentRates = {
  rates: [
    { metal_type: 'Gold', purity: '916', rate_per_gram: 1000, rate_per_unit: 1000, rate_unit: 'gram' },
    { metal_type: 'Silver', purity: '999', rate_per_gram: 80, rate_per_unit: 80, rate_unit: 'gram' }
  ]
};
const exchangeItem = (overrides = {}) => ({
  product_name: 'Old chain',
  category: 'Chain',
  metal_type: 'Gold',
  purity: '22K',
  weight: 4,
  wastage_weight: 2,
  credit_amount: 1,
  ...overrides
});

test('normalizes valid billing follow-up date, time, and note', () => {
  const result = normalizeBillingFollowUp({
    follow_up_date: '2026-10-21',
    follow_up_time: '10:30',
    note: '  Call the customer  '
  });
  assert.equal(result.error, undefined);
  assert.deepEqual(result.followUp, {
    follow_up_date: '2026-10-21',
    follow_up_time: '10:30',
    note: 'Call the customer'
  });
});

test('rejects invalid billing follow-up date, time, and note', () => {
  assert.match(normalizeBillingFollowUp({ follow_up_date: '2026-02-30' }).error, /valid follow-up date/i);
  assert.match(normalizeBillingFollowUp({ follow_up_date: '2026-10-21', follow_up_time: '25:00' }).error, /valid follow-up time/i);
  assert.match(normalizeBillingFollowUp({ follow_up_date: '2026-10-21', note: 'x'.repeat(1001) }).error, /1000 characters/i);
});

test('defaults GST to 0% for full-payment billing totals', () => {
  const result = normalizeBilling(billingInput());
  assert.equal(result.error, undefined);
  assert.equal(result.billing.sub_total, 15000);
  assert.equal(result.billing.gst_amount, 0);
  assert.equal(result.billing.total_amount, 15000);
  assert.equal(result.billing.payment_method, 'Cash');
  assert.equal(result.billing.invoice_no, undefined);
});

test('stores a valid payment method and rejects unsupported methods', () => {
  const result = normalizeBilling(billingInput({ payment_method: 'UPI' }));
  assert.equal(result.error, undefined);
  assert.equal(result.billing.payment_method, 'UPI');
  assert.match(normalizeBilling(billingInput({ payment_method: 'Crypto' })).error, /payment method/i);
});

test('preserves each customer address in the saved billing payload', () => {
  const result = normalizeBilling(billingInput());
  assert.equal(result.billing.customers[0].address, '12 Gold Street');
});

test('resolves manual billing names from the bilingual product-name catalog', () => {
  const result = mapSelectedProducts([{
    manual_entry: true,
    product_name_id: 7,
    product_name: 'Forged name',
    product_name_ta: 'தவறான பெயர்',
    category: 'Necklace',
    metal_type: 'Gold',
    purity: '22K',
    gross_weight: 10,
    stone_weight: 1,
    net_gold_weight: 9,
    making_charge: 5,
    wastage: 2,
    rate_per_gram: 1000
  }], [], new Map([[7, {
    id: 7,
    name_en: 'Gold Necklace',
    name_ta: 'தங்க நெக்லஸ்',
    status: 'Active'
  }]]), { requireProductNameId: true, requireActiveProductNames: true });

  assert.equal(result.error, undefined);
  assert.equal(result.products[0].product_name, 'Gold Necklace');
  assert.equal(result.products[0].product_name_ta, 'தங்க நெக்லஸ்');
  assert.equal(result.products[0].product_name_id, 7);
});

test('requires a phone number for every bill customer', () => {
  const input = billingInput();
  input.customers[0].phone = '';
  assert.match(normalizeBilling(input).error, /customers 1 phone is required/i);
});

test('calculates GST on products before applying exchange credit', () => {
  const result = normalizeBilling(billingInput({
    payment_type: 'EXCHANGE_GOLD',
    gst_rate: 3,
    exchanges: [exchangeItem()]
  }), currentRates);
  assert.equal(result.error, undefined);
  assert.equal(result.billing.sub_total, 15000);
  assert.equal(result.billing.exchanges[0].metal_type, 'Gold');
  assert.equal(result.billing.exchanges[0].weight, 4);
  assert.equal(result.billing.exchanges[0].wastage_weight, 2);
  assert.equal(result.billing.exchanges[0].net_weight, 2);
  assert.equal(result.billing.exchanges[0].credit_amount, 2000);
  assert.equal(result.billing.gst_amount, 450);
  assert.equal(result.billing.total_amount, 13450);
});

test('values exchange credit using active daily rate and rejects wastage above weight', () => {
  const invalid = normalizeBilling(billingInput({
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [exchangeItem({ weight: 2, wastage_weight: 3 })]
  }), currentRates);
  assert.match(invalid.error, /wastage weight cannot exceed/i);
});

test('generates an exchange item name when none is provided', () => {
  const unnamedItem = exchangeItem({ product_name: '' });
  delete unnamedItem.credit_amount;
  const result = normalizeBilling(billingInput({
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [unnamedItem]
  }), currentRates);
  assert.equal(result.error, undefined);
  assert.equal(result.billing.exchanges[0].product_name, 'Gold 22K exchange item');
});

test('uses the selected metal purity daily rate for exchange credit', () => {
  const result = normalizeBilling(billingInput({
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [exchangeItem({ metal_type: 'Silver', purity: '999', weight: 5, wastage_weight: 1 })]
  }), currentRates);
  assert.equal(result.error, undefined);
  assert.equal(result.billing.exchanges[0].net_weight, 4);
  assert.equal(result.billing.exchanges[0].credit_amount, 320);
  assert.equal(result.billing.exchanges[0].weight_unit, 'gram');
});

test('allows a manually entered exchange rate and calculates the exchange amount from it', () => {
  const result = normalizeBilling(billingInput({
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [exchangeItem({ rate_per_unit: 1250 })]
  }), currentRates);
  assert.equal(result.error, undefined);
  assert.equal(result.billing.exchanges[0].rate_per_unit, 1250);
  assert.equal(result.billing.exchanges[0].credit_amount, 2500);
});

test('accepts a manual exchange rate when no daily rate is available', () => {
  const result = normalizeBilling(billingInput({
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [exchangeItem({ rate_per_unit: 900 })]
  }));
  assert.equal(result.error, undefined);
  assert.equal(result.billing.exchanges[0].credit_amount, 1800);
});

test('rejects invalid manually entered exchange rates', () => {
  const result = normalizeBilling(billingInput({
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [exchangeItem({ rate_per_unit: -1 })]
  }), currentRates);
  assert.match(result.error, /rate/i);
});

test('accepts a custom GST rate and calculates the GST amount and total', () => {
  const result = normalizeBilling(billingInput({ gst_rate: 3.33 }));
  assert.equal(result.error, undefined);
  assert.equal(result.billing.gst_amount, 499.5);
  assert.equal(result.billing.total_amount, 15499.5);
});

test('calculates inclusive GST without adding tax on top of the bill total', () => {
  const result = normalizeBilling(billingInput({ gst_rate: 18, tax_mode: 'inclusive' }));
  assert.equal(result.error, undefined);
  assert.equal(result.billing.tax_mode, 'inclusive');
  assert.equal(result.billing.gst_amount, 2288.14);
  assert.equal(result.billing.total_amount, 15000);
});

test('defaults cash collected to the total and rejects collection above the total', () => {
  const fullPayment = normalizeBilling(billingInput({ gst_rate: 18 }));
  assert.equal(fullPayment.billing.paid_amount, 17700);
  assert.equal(fullPayment.billing.balance_due, 0);

  const overpaid = normalizeBilling(billingInput({ paid_amount: 17700.01, gst_rate: 18 }));
  assert.match(overpaid.error, /cash collected cannot exceed/i);
});

test('rejects unsupported tax modes', () => {
  assert.match(normalizeBilling(billingInput({ tax_mode: 'somewhere-else' })).error, /tax mode/i);
});

test('applies discount before GST and exchange credit after tax', () => {
  const result = normalizeBilling(billingInput({
    discount_amount: 1000,
    gst_rate: 3,
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [exchangeItem()]
  }), currentRates);
  assert.equal(result.error, undefined);
  assert.equal(result.billing.discount_amount, 1000);
  assert.equal(result.billing.gst_amount, 420);
  assert.equal(result.billing.total_amount, 12420);
});

test('rejects discounts above subtotal but returns cash for excess exchange credit', () => {
  assert.match(normalizeBilling(billingInput({ discount_amount: 15001 })).error, /discount/i);
  const result = normalizeBilling(billingInput({
    discount_amount: 14000,
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [exchangeItem({ weight: 10, wastage_weight: 2 })]
  }), currentRates);
  assert.equal(result.error, undefined);
  assert.equal(result.billing.cash_refund_amount, 7000);
  assert.equal(result.billing.total_amount, 0);
});

test('records exchange value above the full bill subtotal as a cash refund', () => {
  const result = normalizeBilling(billingInput({
    products: [{ product_name: 'Gold chain', category: 'Chain', purity: '22K', price: 10000 }],
    payment_type: 'EXCHANGE_GOLD',
    gst_rate: 3,
    exchanges: [exchangeItem({ weight: 50, wastage_weight: 0 })]
  }), currentRates);

  assert.equal(result.error, undefined);
  assert.equal(result.billing.exchanges[0].credit_amount, 50000);
  assert.equal(result.billing.cash_refund_amount, 39700);
  assert.equal(result.billing.gst_amount, 300);
  assert.equal(result.billing.total_amount, 0);
  assert.equal(result.billing.paid_amount, 0);
  assert.equal(result.billing.balance_due, 0);
});

test('calculates GST on discounted product value when exchange credit exceeds the bill', () => {
  const result = normalizeBilling(billingInput({
    products: [{ product_name: 'Gold chain', category: 'Chain', purity: '22K', price: 77316 }],
    discount_amount: 316,
    payment_type: 'EXCHANGE_GOLD',
    gst_rate: 6,
    exchanges: [exchangeItem({ weight: 700, wastage_weight: 0 })]
  }), currentRates);

  assert.equal(result.error, undefined);
  assert.equal(result.billing.gst_amount, 4620);
  assert.equal(result.billing.total_amount, 0);
  assert.equal(result.billing.cash_refund_amount, 618380);
});

test('applies exchange credit after inclusive GST is calculated', () => {
  const result = normalizeBilling(billingInput({
    payment_type: 'EXCHANGE_GOLD',
    gst_rate: 18,
    tax_mode: 'inclusive',
    exchanges: [exchangeItem()]
  }), currentRates);

  assert.equal(result.error, undefined);
  assert.equal(result.billing.gst_amount, 2288.14);
  assert.equal(result.billing.total_amount, 13000);
});

test('rejects invalid GST rates', () => {
  assert.match(normalizeBilling(billingInput({ gst_rate: -1 })).error, /GST rate/i);
  assert.match(normalizeBilling(billingInput({ gst_rate: 101 })).error, /GST rate/i);
  assert.match(normalizeBilling(billingInput({ gst_rate: 'not-a-number' })).error, /GST rate/i);
});

test('accepts exchange equal to subtotal and still requires an exchange item', () => {
  const exact = normalizeBilling(billingInput({
    payment_type: 'EXCHANGE_GOLD',
    exchanges: [exchangeItem({ weight: 15, wastage_weight: 0 })]
  }), currentRates);
  assert.equal(exact.error, undefined);
  assert.equal(exact.billing.cash_refund_amount, 0);
  assert.equal(exact.billing.total_amount, 0);
  assert.match(normalizeBilling(billingInput({ payment_type: 'EXCHANGE_GOLD' })).error, /at least one exchange/i);
});

test('uses catalog details and catalog price instead of client-submitted product values', () => {
  const selected = mapSelectedProducts([{
    product_id: 12,
    product_name: 'Forged product',
    category: 'Forged category',
    purity: '24K',
    price: 1
  }], [{
    id: 12,
    name: 'Catalog necklace',
    category: 'Necklace',
    purity: '22K',
    gross_weight: 8.25,
    net_gold_weight: 7.5,
    making_charge_type: 'Fixed Amount',
    making_charge: 1200,
    gold_rate_per_gram: 7200,
    offer_price: 12000,
    final_selling_price: 12500,
    mrp: 15000,
    status: 'Active'
  }]);
  assert.deepEqual(selected, {
    products: [{
      product_id: 12,
      product_name: 'Catalog necklace',
      category: 'Necklace',
      metal_type: '',
      purity: '22K',
      gross_weight: 8.25,
      net_gold_weight: 7.5,
      making_charge_type: 'Fixed Amount',
      making_charge: 1200,
      rate_per_gram: 7200,
      rate_unit: 'gram',
      gold_value: null,
      mrp: 15000,
      offer_type: 'None',
      offer_price: 12000,
      discount_amount: 0,
      tax_amount: 0,
      price: 12500
    }]
  });
});

test('reprices legacy catalog products using the active metal rate and composite purity label', () => {
  const selected = mapSelectedProducts([{
    product_id: 13,
    price: 1
  }], [{
    id: 13,
    name: 'Legacy gold chain',
    category: 'Chain',
    metal_type: 'Gold',
    purity: '22K / 916',
    gross_weight: 10,
    net_gold_weight: 10,
    making_charge_type: 'Percentage',
    making_charge: 5,
    wastage_type: 'Percentage',
    wastage: 0,
    stone_weight: 0,
    stone_charges: 0,
    other_charges: 0,
    gst_rate: 0,
    price_includes_gst: false,
    gold_rate_per_gram: 500,
    offer_type: 'None',
    offer: 0,
    fixed_discount_amount: 0,
    final_selling_price: 500,
    status: 'Active'
  }], new Map(), {}, currentRates);

  assert.equal(selected.error, undefined);
  assert.equal(selected.products[0].rate_per_gram, 1000);
  assert.equal(selected.products[0].price, 10500);
});

test('rejects weighted catalog products when no active matching metal rate exists', () => {
  const selected = mapSelectedProducts([{ product_id: 14 }], [{
    id: 14,
    name: 'Unpriced platinum chain',
    metal_type: 'Platinum',
    purity: '950',
    net_gold_weight: 10,
    making_charge_type: 'Fixed Amount',
    making_charge: 0,
    wastage_type: 'Fixed Amount',
    wastage: 0,
    stone_charges: 0,
    other_charges: 0,
    gst_rate: 0,
    price_includes_gst: false,
    offer_type: 'None',
    offer: 0,
    fixed_discount_amount: 0,
    final_selling_price: 100,
    status: 'Active'
  }], new Map(), {}, currentRates);

  assert.match(selected.error, /no active platinum rate matches purity 950/i);
});

test('calculates and saves manually entered product prices from weights and percentage charges', () => {
  const manualProduct = {
    manual_entry: true,
    product_name: 'Handmade ring',
    category: 'Ring',
    metal_type: 'Gold',
    purity: '22K',
    gross_weight: 10,
    stone_weight: 2,
    net_gold_weight: 8,
    making_charge: 10,
    wastage: 2,
    rate_per_gram: 1000,
    price: 1
  };
  const selected = mapSelectedProducts([manualProduct], []);
  assert.equal(selected.error, undefined);
  assert.equal(selected.products[0].price, 8960);

  const result = normalizeBilling(billingInput({ products: selected.products }));
  assert.equal(result.error, undefined);
  assert.equal(result.billing.sub_total, 8960);
  assert.equal(result.billing.products[0].manual_entry, true);
  assert.equal(result.billing.products[0].metal_type, 'Gold');
  assert.equal(result.billing.products[0].gross_weight, 10);
  assert.equal(result.billing.products[0].stone_weight, 2);
  assert.equal(result.billing.products[0].net_gold_weight, 8);
  assert.equal(result.billing.products[0].price, 8960);
});

test('allows an optional category and fixed-amount making charge and wastage', () => {
  const selected = mapSelectedProducts([{
    manual_entry: true,
    product_name: 'Gold Necklace',
    metal_type: 'Gold',
    purity: '22K',
    gross_weight: 10,
    stone_weight: 2,
    net_gold_weight: 8,
    making_charge_type: 'Fixed Amount',
    making_charge: 500,
    wastage_type: 'Fixed Amount',
    wastage: 250,
    rate_per_gram: 1000
  }], []);

  assert.equal(selected.error, undefined);
  assert.equal(selected.products[0].category, '');
  assert.equal(selected.products[0].making_charge_type, 'Fixed Amount');
  assert.equal(selected.products[0].wastage_type, 'Fixed Amount');
  assert.equal(selected.products[0].price, 8750);
});

test('rejects manual products when net weight does not match gross weight less stone weight', () => {
  const result = mapSelectedProducts([{
    manual_entry: true,
    product_name: 'Handmade ring',
    category: 'Ring',
    metal_type: 'Gold',
    purity: '22K',
    gross_weight: 10,
    stone_weight: 2,
    net_gold_weight: 9,
    making_charge: 10,
    wastage: 2,
    rate_per_gram: 1000
  }], []);
  assert.match(result.error, /net weight must equal gross weight minus stone weight/i);
});

test('rejects products that are missing from or inactive in the catalog', () => {
  assert.match(mapSelectedProducts([{ product_id: 99 }], []).error, /no longer active/i);
  assert.match(mapSelectedProducts([{ product_id: 12 }], [{
    id: 12, name: 'Inactive', category: 'Ring', purity: '18K', status: 'Inactive'
  }]).error, /no longer active/i);
});
