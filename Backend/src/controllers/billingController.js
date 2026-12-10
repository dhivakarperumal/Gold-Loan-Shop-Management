const {
  createBilling,
  createBillingFollowUp,
  createBillingFromTackOrder,
  deleteBilling,
  getBillingById,
  getBillingProductsByIds,
  listBillingFollowUps,
  listBillings,
  recordBillingPayment,
  updateBillingFollowUpStatus,
  updateBilling
} = require('../modules/billingModule');
const { getProductNamesByIds } = require('../modules/productNameModule');
const { findGoldRateForPurity, getCurrentGoldRates } = require('../modules/goldRateModule');
const { priceProductAtCurrentRate } = require('../services/productPricing');
const { parseDateRange } = require('../utils/dateRange');
const { generateInvoiceNumber } = require('../modules/codeGenerationModule');

const PAYMENT_TYPES = new Set(['FULL_PAYMENT', 'EXCHANGE_GOLD']);
const PAYMENT_METHODS = new Set(['Cash', 'UPI', 'Card', 'Bank Transfer', 'Cheque', 'Other']);
const TAX_MODES = new Set(['exclusive', 'inclusive']);
const MAX_ITEMS = 100;
const GST_RATE = 0;

function normalizeText(value, field, maxLength, required = false) {
  if (typeof value !== 'string') return required ? { error: `${field} is required` } : { value: '' };
  const normalized = value.trim();
  if (required && !normalized) return { error: `${field} is required` };
  if (normalized.length > maxLength) return { error: `${field} must be ${maxLength} characters or fewer` };
  return { value: normalized };
}

function normalizeMoney(value, field, required = true) {
  if (value === '' || value == null) {
    return required ? { error: `${field} is required` } : { value: 0 };
  }
  if (!['number', 'string'].includes(typeof value) || (typeof value === 'string' && !value.trim())) {
    return { error: `${field} must be a valid non-negative amount` };
  }
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > 9999999999.99) {
    return { error: `${field} must be a valid non-negative amount` };
  }
  return { value: Math.round((amount + Number.EPSILON) * 100) / 100 };
}

function normalizeWeight(value, field, required = true) {
  if (value === '' || value == null) {
    return required ? { error: `${field} is required` } : { value: 0 };
  }
  if (!['number', 'string'].includes(typeof value) || (typeof value === 'string' && !value.trim())) {
    return { error: `${field} must be a valid non-negative weight` };
  }
  const weight = Number(value);
  if (!Number.isFinite(weight) || weight < 0 || weight > 999999999.999) {
    return { error: `${field} must be a valid non-negative weight` };
  }
  return { value: Math.round((weight + Number.EPSILON) * 1000) / 1000 };
}

function normalizeManualProduct(item, index, productNamesById = new Map(), options = {}) {
  const field = `Product ${index + 1}`;
  const rawProductNameId = item.product_name_id;
  const productNameId = rawProductNameId == null || rawProductNameId === ''
    ? null
    : Number(rawProductNameId);
  if (productNameId !== null && (!Number.isSafeInteger(productNameId) || productNameId < 1)) {
    return { error: `${field} name is invalid` };
  }
  if (options.requireProductNameId && productNameId === null) {
    return { error: `${field} must select a product name from the bilingual product names list` };
  }
  const savedProductName = productNameId === null ? null : productNamesById.get(productNameId);
  if (productNameId !== null && !savedProductName) {
    return { error: `${field} name is no longer available` };
  }
  if (options.requireActiveProductNames && savedProductName?.status !== 'Active') {
    return { error: `${field} name is inactive` };
  }
  const productName = normalizeText(
    savedProductName?.name_en ?? item.product_name,
    `${field} name`,
    150,
    true
  );
  const productNameTamil = normalizeText(
    savedProductName?.name_ta ?? item.product_name_ta,
    `${field} Tamil name`,
    150
  );
  const category = normalizeText(item.category, `${field} category`, 100);
  const metalType = normalizeText(item.metal_type, `${field} metal type`, 100, true);
  const purity = normalizeText(item.purity, `${field} purity`, 50, true);
  const makingChargeType = item.making_charge_type == null || item.making_charge_type === ''
    ? 'Percentage'
    : item.making_charge_type;
  const wastageType = item.wastage_type == null || item.wastage_type === ''
    ? 'Percentage'
    : item.wastage_type;
  if (productName.error || productNameTamil.error || category.error || metalType.error || purity.error) {
    return { error: productName.error || productNameTamil.error || category.error || metalType.error || purity.error };
  }
  if (!['Percentage', 'Fixed Amount'].includes(makingChargeType)) {
    return { error: `${field} making charge type must be Percentage or Fixed Amount` };
  }
  if (!['Percentage', 'Fixed Amount'].includes(wastageType)) {
    return { error: `${field} wastage type must be Percentage or Fixed Amount` };
  }

  const grossWeight = normalizeWeight(item.gross_weight, `${field} gross weight`);
  const stoneWeight = normalizeWeight(item.stone_weight, `${field} stone weight`, false);
  const makingCharge = normalizeMoney(item.making_charge, `${field} making charge`);
  const wastage = normalizeMoney(item.wastage, `${field} wastage`);
  const rate = normalizeMoney(item.rate_per_gram, `${field} rate per gram`);
  if (grossWeight.error || stoneWeight.error || makingCharge.error || wastage.error || rate.error) {
    return {
      error: grossWeight.error || stoneWeight.error || makingCharge.error || wastage.error || rate.error
    };
  }
  if (grossWeight.value <= 0) return { error: `${field} gross weight must be greater than zero` };
  if (stoneWeight.value > grossWeight.value) return { error: `${field} stone weight cannot exceed gross weight` };
  if (rate.value <= 0) return { error: `${field} rate per gram must be greater than zero` };
  if ((makingChargeType === 'Percentage' && makingCharge.value > 100)
    || (wastageType === 'Percentage' && wastage.value > 100)) {
    return { error: `${field} percentage charges must be between 0 and 100` };
  }

  const netWeight = Math.round((grossWeight.value - stoneWeight.value) * 1000) / 1000;
  const enteredNetWeight = normalizeWeight(item.net_gold_weight, `${field} net weight`);
  if (enteredNetWeight.error) return enteredNetWeight;
  if (enteredNetWeight.value !== netWeight) {
    return { error: `${field} net weight must equal gross weight minus stone weight` };
  }
  if (netWeight <= 0) return { error: `${field} net weight must be greater than zero` };

  const goldValue = Math.round((netWeight * rate.value + Number.EPSILON) * 100) / 100;
  const makingValue = makingChargeType === 'Percentage'
    ? Math.round((goldValue * makingCharge.value / 100 + Number.EPSILON) * 100) / 100
    : makingCharge.value;
  const wastageValue = wastageType === 'Percentage'
    ? Math.round((netWeight * wastage.value / 100 * rate.value + Number.EPSILON) * 100) / 100
    : wastage.value;
  const price = Math.round((goldValue + makingValue + wastageValue + Number.EPSILON) * 100) / 100;
  if (price > 9999999999.99) return { error: `${field} price exceeds the supported limit` };

  return {
    product_id: null,
    manual_entry: true,
    product_name_id: productNameId,
    product_name: productName.value,
    product_name_ta: productNameTamil.value,
    category: category.value,
    metal_type: metalType.value,
    purity: purity.value,
    gross_weight: grossWeight.value,
    stone_weight: stoneWeight.value,
    net_gold_weight: netWeight,
    making_charge_type: makingChargeType,
    making_charge: makingCharge.value,
    wastage_type: wastageType,
    wastage: wastage.value,
    rate_per_gram: rate.value,
    rate_unit: 'gram',
    gold_value: goldValue,
    price
  };
}

function normalizePeople(value, field) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_ITEMS) {
    return { error: `Add between 1 and ${MAX_ITEMS} ${field}` };
  }
  const entries = [];
  for (const [index, person] of value.entries()) {
    if (!person || typeof person !== 'object' || Array.isArray(person)) {
      return { error: `${field} ${index + 1} is invalid` };
    }
    const name = normalizeText(person.name, `${field} ${index + 1} name`, 150, true);
    const phone = normalizeText(person.phone, `${field} ${index + 1} phone`, 32, true);
    const email = normalizeText(person.email, `${field} ${index + 1} email`, 254);
    const address = normalizeText(person.address, `${field} ${index + 1} address`, 500);
    if (name.error || phone.error || email.error || address.error) {
      return { error: name.error || phone.error || email.error || address.error };
    }
    if (email.value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value)) {
      return { error: `${field} ${index + 1} email is invalid` };
    }
    entries.push({ name: name.value, phone: phone.value, email: email.value, address: address.value });
  }
  return { value: entries };
}

function normalizeItems(value, field, withCredit = false, productNamesById = new Map()) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_ITEMS) {
    return { error: `Add between 1 and ${MAX_ITEMS} ${field}` };
  }
  const entries = [];
  for (const [index, item] of value.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { error: `${field} ${index + 1} is invalid` };
    }
    if (!withCredit && item.manual_entry === true) {
      const manualProduct = normalizeManualProduct(item, index, productNamesById);
      if (manualProduct.error) return manualProduct;
      entries.push(manualProduct);
      continue;
    }
    const defaultProductName = withCredit
      ? `${item.metal_type || 'Gold'} ${item.purity || ''} exchange item`.trim()
      : '';
    const rawProductName = withCredit && (typeof item.product_name !== 'string' || !item.product_name.trim())
      ? defaultProductName
      : item.product_name;
    const productName = normalizeText(rawProductName, `${field} ${index + 1} product name`, 150, true);
    const category = normalizeText(item.category, `${field} ${index + 1} category`, 100, true);
    const purity = normalizeText(item.purity, `${field} ${index + 1} purity`, 30, withCredit);
    const metalType = withCredit
      ? normalizeText(item.metal_type == null ? 'Gold' : item.metal_type, `${field} ${index + 1} metal type`, 30, true)
      : { value: '' };
    if (productName.error || category.error || purity.error || metalType.error) {
      return { error: productName.error || category.error || purity.error || metalType.error };
    }
    const entry = {
      product_name: productName.value,
      category: category.value,
      purity: purity.value
    };
    if (withCredit) {
      entry.metal_type = metalType.value;
    } else {
      const price = normalizeMoney(item.price, `${field} ${index + 1} price`);
      if (price.error) return { error: price.error };
      entry.price = price.value;
    }
    entries.push(entry);
  }
  return { value: entries };
}

function normalizeExchangeItems(value, currentRateSet) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_ITEMS) {
    return { error: `Add between 1 and ${MAX_ITEMS} exchange items` };
  }
  const entries = [];
  for (const [index, item] of value.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { error: `exchange items ${index + 1} is invalid` };
    }
    const exchangeProductName = typeof item.product_name === 'string' && item.product_name.trim()
      ? item.product_name
      : `${item.metal_type || 'Gold'} ${item.purity || ''} exchange item`.trim();
    const details = normalizeItems([{
      product_name: exchangeProductName,
      category: item.category,
      metal_type: item.metal_type,
      purity: item.purity
    }], 'exchange items', true);
    if (details.error) return { error: details.error.replace('exchange items 1', `exchange items ${index + 1}`) };
    const weight = normalizeWeight(item.weight, `exchange item ${index + 1} weight`);
    const wastageWeight = normalizeWeight(item.wastage_weight, `exchange item ${index + 1} wastage weight`, false);
    if (weight.error || wastageWeight.error) return { error: weight.error || wastageWeight.error };
    if (wastageWeight.value > weight.value) {
      return { error: `Exchange item ${index + 1} wastage weight cannot exceed its weight` };
    }

    const exchange = details.value[0];
    const rate = findGoldRateForPurity(currentRateSet, exchange.purity, exchange.metal_type);
    const enteredRate = item.rate_per_unit == null || item.rate_per_unit === ''
      ? null
      : normalizeMoney(item.rate_per_unit, `exchange item ${index + 1} rate`);
    if (enteredRate?.error) return enteredRate;
    if (!rate && !enteredRate) {
      return { error: `No active daily rate exists for exchange item ${index + 1} (${exchange.metal_type} ${exchange.purity})` };
    }
    if (weight.value <= 0) return { error: `Exchange item ${index + 1} weight must be greater than zero` };
    const netWeight = Math.round((weight.value - wastageWeight.value) * 1000) / 1000;
    const ratePerUnit = enteredRate?.value ?? Number(rate.rate_per_unit ?? rate.rate_per_gram);
    if (!Number.isFinite(ratePerUnit) || ratePerUnit <= 0) {
      return { error: `The rate for exchange item ${index + 1} is invalid` };
    }
    const rateUnit = rate?.rate_unit || (exchange.metal_type === 'Diamond' ? 'carat' : 'gram');
    entries.push({
      ...exchange,
      weight: weight.value,
      wastage_weight: wastageWeight.value,
      net_weight: netWeight,
      weight_unit: rateUnit === 'carat' ? 'carat' : 'gram',
      rate_per_unit: ratePerUnit,
      rate_unit: rateUnit,
      credit_amount: Math.round((netWeight * ratePerUnit + Number.EPSILON) * 100) / 100
    });
  }
  return { value: entries };
}

function normalizeBilling(body, currentRateSet = null, productNamesById = new Map()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Billing details are required' };
  }
  const paymentType = body.payment_type;
  if (!PAYMENT_TYPES.has(paymentType)) return { error: 'Select a valid payment type' };
  const paymentMethod = body.payment_method == null || body.payment_method === ''
    ? 'Cash'
    : typeof body.payment_method === 'string' ? body.payment_method.trim() : '';
  if (!PAYMENT_METHODS.has(paymentMethod)) return { error: 'Select a valid payment method' };
  const customers = normalizePeople(body.customers, 'customers');
  if (customers.error) return customers;
  const products = normalizeItems(body.products, 'products', false, productNamesById);
  if (products.error) return products;

  const rawExchanges = body.exchanges == null ? [] : body.exchanges;
  if (!Array.isArray(rawExchanges)) return { error: 'Exchanges must be an array' };
  if (paymentType === 'EXCHANGE_GOLD' && rawExchanges.length === 0) {
    return { error: 'Add at least one exchange item' };
  }
  if (paymentType === 'FULL_PAYMENT' && rawExchanges.length > 0) {
    return { error: 'Exchange items are only allowed with Exchange Gold payment' };
  }
  let exchanges = [];
  if (rawExchanges.length > 0) {
    const normalizedExchanges = normalizeExchangeItems(rawExchanges, currentRateSet);
    if (normalizedExchanges.error) return normalizedExchanges;
    exchanges = normalizedExchanges.value;
  }

  const subTotal = Math.round(products.value.reduce((sum, product) => sum + product.price, 0) * 100) / 100;
  const discount = normalizeMoney(body.discount_amount, 'Discount amount', false);
  if (discount.error) return discount;
  if (discount.value > subTotal) return { error: 'Discount cannot exceed the products subtotal' };
  const exchangeCredit = Math.round(exchanges.reduce((sum, exchange) => sum + exchange.credit_amount, 0) * 100) / 100;
  const rawGstRate = body.gst_rate == null || body.gst_rate === '' ? GST_RATE : Number(body.gst_rate);
  if (!Number.isFinite(rawGstRate) || rawGstRate < 0 || rawGstRate > 100) {
    return { error: 'GST rate must be a valid percentage between 0 and 100' };
  }
  const taxMode = body.tax_mode == null ? 'exclusive' : body.tax_mode;
  if (!TAX_MODES.has(taxMode)) return { error: 'Select a valid tax mode' };
  const gstRate = Math.round(rawGstRate * 100) / 100;
  const taxableSubtotal = Math.max(0, subTotal - discount.value);
  const gstAmount = Math.round(taxableSubtotal * (taxMode === 'inclusive' ? gstRate / (100 + gstRate) : gstRate / 100) * 100) / 100;
  const totalBeforeExchange = Math.round((taxableSubtotal + (taxMode === 'inclusive' ? 0 : gstAmount)) * 100) / 100;
  const cashRefundAmount = Math.round(Math.max(0, exchangeCredit - totalBeforeExchange) * 100) / 100;
  if (cashRefundAmount > 9999999999.99) {
    return { error: 'Cash refund exceeds the supported limit' };
  }
  const totalAmount = Math.round(Math.max(0, totalBeforeExchange - exchangeCredit) * 100) / 100;
  const paid = body.paid_amount == null || body.paid_amount === ''
    ? { value: totalAmount }
    : normalizeMoney(body.paid_amount, 'Cash collected', false);
  if (paid.error) return paid;
  if (paid.value > totalAmount) return { error: 'Cash collected cannot exceed the total bill' };
  const balanceDue = Math.round(Math.max(0, totalAmount - paid.value) * 100) / 100;
  if (subTotal > 9999999999.99 || gstAmount > 9999999999.99 || totalBeforeExchange > 9999999999.99) {
    return { error: 'Bill total exceeds the supported limit' };
  }

  return {
    billing: {
      customers: customers.value,
      products: products.value,
      exchanges,
      payment_type: paymentType,
      payment_method: paymentMethod,
      tax_mode: taxMode,
      sub_total: subTotal,
      discount_amount: discount.value,
      gst_amount: gstAmount,
      total_amount: totalAmount,
      paid_amount: paid.value,
      balance_due: balanceDue,
      cash_refund_amount: cashRefundAmount
    }
  };
}

function mapSelectedProducts(
  rawProducts,
  catalogProducts,
  productNamesById = new Map(),
  options = {},
  currentRateSet = null
) {
  if (!Array.isArray(rawProducts) || rawProducts.length < 1 || rawProducts.length > MAX_ITEMS) {
    return { error: `Add between 1 and ${MAX_ITEMS} products` };
  }
  const productIds = rawProducts.map((product, index) => {
    if (!product || typeof product !== 'object' || Array.isArray(product)) return null;
    if (product.manual_entry === true) return null;
    const id = Number(product.product_id);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  });
  const invalidIndex = productIds.findIndex((id, index) => (
    id == null && rawProducts[index]?.manual_entry !== true
  ));
  if (invalidIndex !== -1) return { error: `Product ${invalidIndex + 1} must be selected from the catalog` };

  const byId = new Map(catalogProducts.map((product) => [Number(product.id), product]));
  const products = [];
  for (const [index, productId] of productIds.entries()) {
    if (rawProducts[index]?.manual_entry === true) {
      const manualProduct = normalizeManualProduct(rawProducts[index], index, productNamesById, options);
      if (manualProduct.error) return manualProduct;
      products.push(manualProduct);
      continue;
    }
    const catalogProduct = byId.get(productId);
    if (!catalogProduct || catalogProduct.status !== 'Active') {
      return { error: `Product ${index + 1} is no longer active in the catalog` };
    }
    const currentPricing = currentRateSet
      ? priceProductAtCurrentRate(catalogProduct, currentRateSet.rates || [])
      : { rate: null, pricing: null };
    if (currentPricing.error) {
      return { error: `Product ${index + 1} cannot be priced: ${currentPricing.error}` };
    }
    const price = currentPricing.pricing?.final_selling_price ?? (Number(catalogProduct.final_selling_price) > 0
      ? Number(catalogProduct.final_selling_price)
      : Number(catalogProduct.offer_price) > 0
        ? Number(catalogProduct.offer_price)
        : Number(catalogProduct.mrp || 0));
    products.push({
      product_id: productId,
      product_name: catalogProduct.name,
      category: catalogProduct.category,
      metal_type: catalogProduct.metal_type || '',
      purity: catalogProduct.purity || '',
      gross_weight: catalogProduct.gross_weight == null ? null : Number(catalogProduct.gross_weight),
      net_gold_weight: catalogProduct.net_gold_weight == null ? null : Number(catalogProduct.net_gold_weight),
      making_charge_type: catalogProduct.making_charge_type || '',
      making_charge: catalogProduct.making_charge == null ? null : Number(catalogProduct.making_charge),
      rate_per_gram: currentPricing.rate
        ? Number(currentPricing.rate.rate_per_unit ?? currentPricing.rate.rate_per_gram)
        : catalogProduct.gold_rate_per_gram == null ? null : Number(catalogProduct.gold_rate_per_gram),
      rate_unit: currentPricing.rate?.rate_unit || 'gram',
      gold_value: currentPricing.pricing?.gold_value
        ?? (catalogProduct.gold_value == null ? null : Number(catalogProduct.gold_value)),
      mrp: catalogProduct.mrp == null ? null : Number(catalogProduct.mrp),
      offer_type: catalogProduct.offer_type || 'None',
      offer_price: currentPricing.pricing?.offer_price
        ?? (catalogProduct.offer_price == null ? null : Number(catalogProduct.offer_price)),
      discount_amount: currentPricing.pricing?.applied_discount
        ?? (catalogProduct.applied_discount == null ? 0 : Number(catalogProduct.applied_discount)),
      tax_amount: currentPricing.pricing?.tax_amount
        ?? (catalogProduct.tax_amount == null ? 0 : Number(catalogProduct.tax_amount)),
      price
    });
  }
  return { products };
}

async function resolveSelectedProducts(rawProducts, options = {}, currentRateSet = null) {
  if (!Array.isArray(rawProducts) || rawProducts.length < 1 || rawProducts.length > MAX_ITEMS) {
    return { error: `Add between 1 and ${MAX_ITEMS} products` };
  }
  const productIds = rawProducts.map((product) => {
    if (product?.manual_entry === true) return null;
    const id = Number(product?.product_id);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  });
  if (productIds.some((id, index) => id == null && rawProducts[index]?.manual_entry !== true)) {
    return mapSelectedProducts(rawProducts, []);
  }
  const selectedIds = [...new Set(productIds.filter((id) => id != null))];
  const manualNameIds = [];
  for (const [index, product] of rawProducts.entries()) {
    if (product?.manual_entry !== true) continue;
    if (product.product_name_id == null || product.product_name_id === '') {
      if (options.requireProductNameId) {
        return { error: `Product ${index + 1} must select a product name from the bilingual product names list` };
      }
      continue;
    }
    const id = Number(product.product_name_id);
    if (!Number.isSafeInteger(id) || id < 1) return { error: `Product ${index + 1} name is invalid` };
    manualNameIds.push(id);
  }
  const uniqueNameIds = [...new Set(manualNameIds)];
  const [catalogProducts, productNames] = await Promise.all([
    selectedIds.length ? getBillingProductsByIds(selectedIds) : [],
    uniqueNameIds.length ? getProductNamesByIds(uniqueNameIds) : []
  ]);
  const productNamesById = new Map(productNames.map((productName) => [Number(productName.id), productName]));
  const mappedProducts = mapSelectedProducts(
    rawProducts,
    catalogProducts,
    productNamesById,
    options,
    currentRateSet
  );
  return mappedProducts.error ? mappedProducts : { ...mappedProducts, productNamesById };
}

async function getBillings(req, res, next) {
  const range = parseDateRange(req.query);
  if (range.error) return res.status(400).json({ message: range.error });
  try {
    return res.json(await listBillings(range));
  } catch (error) {
    return next(error);
  }
}

async function postBilling(req, res, next) {
  try {
    const currentRateSet = await getCurrentGoldRates();
    const { products, productNamesById, error: productsError } = await resolveSelectedProducts(req.body?.products, {
      requireProductNameId: true,
      requireActiveProductNames: true
    }, currentRateSet || { rates: [] });
    if (productsError) return res.status(400).json({ message: productsError });
    const { billing, error } = normalizeBilling({ ...req.body, products }, currentRateSet, productNamesById);
    if (error) return res.status(400).json({ message: error });
    billing.invoice_no = await generateInvoiceNumber();
    return res.status(201).json(await createBilling(billing));
  } catch (error) {
    return next(error);
  }
}

function validBillingId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function normalizeBillingFollowUp(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Follow-up details are required' };
  }
  const date = body.follow_up_date;
  const parsedDate = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? new Date(`${date}T00:00:00.000Z`)
    : null;
  if (!parsedDate || Number.isNaN(parsedDate.valueOf()) || parsedDate.toISOString().slice(0, 10) !== date) {
    return { error: 'Enter a valid follow-up date' };
  }
  const time = body.follow_up_time == null || body.follow_up_time === '' ? null : body.follow_up_time;
  if (time !== null && (typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))) {
    return { error: 'Enter a valid follow-up time' };
  }
  const note = body.note == null ? '' : body.note;
  if (typeof note !== 'string' || note.length > 1000) {
    return { error: 'Follow-up note must be 1000 characters or fewer' };
  }
  return {
    followUp: {
      follow_up_date: date,
      follow_up_time: time,
      note: note.trim()
    }
  };
}

async function postOrderBill(req, res, next) {
  const id = validBillingId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Take order ID is invalid.' });
  const body = req.body || {};
  const paymentType = body.payment_type || 'FULL_PAYMENT';
  if (!PAYMENT_TYPES.has(paymentType)) {
    return res.status(400).json({ message: 'Select a valid payment type.' });
  }
  const collectRemaining = body.collect_remaining === true;
  const collectedAmount = body.collected_amount == null || body.collected_amount === ''
    ? 0
    : Number(body.collected_amount);
  if (!Number.isFinite(collectedAmount) || collectedAmount < 0 || collectedAmount > 9999999999.99) {
    return res.status(400).json({ message: 'Collected amount must be a valid non-negative amount.' });
  }
  const paymentMethod = body.payment_method == null || body.payment_method === ''
    ? (collectRemaining || collectedAmount > 0 ? 'Cash' : 'Not specified')
    : body.payment_method;
  if ((collectedAmount > 0 || paymentMethod !== 'Not specified') && !PAYMENT_METHODS.has(paymentMethod)) {
    return res.status(400).json({ message: 'Select a valid payment method.' });
  }
  let exchanges = [];
  if (paymentType === 'EXCHANGE_GOLD') {
    try {
      const currentRateSet = await getCurrentGoldRates();
      const normalized = normalizeExchangeItems(body.exchanges, currentRateSet);
      if (normalized.error) return res.status(400).json({ message: normalized.error });
      exchanges = normalized.value;
    } catch (error) {
      return next(error);
    }
  } else if (body.exchanges != null) {
    if (!Array.isArray(body.exchanges)) {
      return res.status(400).json({ message: 'Exchange items must be an array.' });
    }
    if (body.exchanges.length > 0) {
      return res.status(400).json({ message: 'Exchange items require Exchange Gold payment type.' });
    }
  }

  try {
    const result = await createBillingFromTackOrder(id, {
      payment_type: paymentType,
      collected_amount: collectedAmount,
      collect_remaining: collectRemaining,
      payment_method: paymentMethod,
      exchanges
    });
    return res.status(result.created ? 201 : 200).json(result);
  } catch (error) {
    const statusByCode = {
      TACK_ORDER_BILL_DATA_INVALID: 422,
      TACK_ORDER_NOT_FOUND: 404,
      TACK_ORDER_NOT_READY: 409
    };
    const status = statusByCode[error.code];
    if (status) return res.status(status).json({ message: error.message });
    return next(error);
  }
}

async function putBilling(req, res, next) {
  const id = validBillingId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Invalid bill ID' });
  try {
    const existing = await getBillingById(id);
    if (!existing) return res.status(404).json({ message: 'Bill not found' });
    if (existing.tack_order_id != null) {
      return res.status(409).json({ message: 'A bill created from a take order cannot be edited.' });
    }
    if (Number(existing.paid_amount) > 0) {
      return res.status(409).json({ message: 'A bill with recorded payments cannot be edited.' });
    }
    const currentRateSet = await getCurrentGoldRates();
    const { products, productNamesById, error: productsError } = await resolveSelectedProducts(
      req.body?.products,
      {},
      currentRateSet || { rates: [] }
    );
    if (productsError) return res.status(400).json({ message: productsError });
    const { billing, error } = normalizeBilling({ ...req.body, products }, currentRateSet, productNamesById);
    if (error) return res.status(400).json({ message: error });
    billing.invoice_no = existing.invoice_no;
    const updated = await updateBilling(id, billing);
    if (!updated) return res.status(404).json({ message: 'Bill not found' });
    return res.json(updated);
  } catch (error) {
    return next(error);
  }
}

async function removeBilling(req, res, next) {
  const id = validBillingId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Invalid bill ID' });
  try {
    const deleted = await deleteBilling(id);
    if (!deleted) return res.status(404).json({ message: 'Bill not found' });
    return res.status(204).end();
  } catch (error) {
    if (error.code === 'TACK_ORDER_BILL_PROTECTED') {
      return res.status(409).json({ message: error.message });
    }
    if (error.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({ message: 'A bill with recorded payments cannot be deleted.' });
    }
    return next(error);
  }
}

async function postBillingPayment(req, res, next) {
  const id = validBillingId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Invalid bill ID' });
  const body = req.body || {};
  const paymentKind = body.payment_kind;
  const accountId = validBillingId(body.account_id);
  const amount = Number(body.amount);
  const paymentMethod = body.payment_method;
  const idempotencyKey = body.idempotency_key;
  const paymentDate = typeof body.payment_date === 'string'
    && /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?)?$/.test(body.payment_date)
    ? body.payment_date.replace('T', ' ')
    : null;
  const referenceNumber = body.reference_number == null ? '' : body.reference_number;
  if (!['PAYMENT', 'REFUND'].includes(paymentKind) || !accountId
    || !Number.isFinite(amount) || amount <= 0 || amount > 9999999999.99
    || !['Cash', 'UPI', 'Card', 'Bank Transfer', 'Cheque', 'Other'].includes(paymentMethod)
    || !paymentDate || typeof idempotencyKey !== 'string' || idempotencyKey.length < 1 || idempotencyKey.length > 150
    || typeof referenceNumber !== 'string' || referenceNumber.length > 100) {
    return res.status(400).json({ message: 'Enter a valid payment date, account, amount, and payment method' });
  }
  try {
    const bill = await recordBillingPayment(id, {
      payment_kind: paymentKind,
      account_id: accountId,
      amount: amount.toFixed(2),
      payment_method: paymentMethod,
      payment_date: paymentDate,
      reference_number: referenceNumber.trim(),
      idempotency_key: idempotencyKey,
      created_by: req.adminUser.user_id
    });
    return res.status(201).json(bill);
  } catch (error) {
    if (error.code === 'BILL_NOT_FOUND') return res.status(404).json({ message: error.message });
    if (error.code === 'FUND_ACCOUNT_NOT_FOUND') return res.status(400).json({ message: error.message });
    if (['REFUND_EXCEEDS_PAID', 'PAYMENT_EXCEEDS_BALANCE', 'INSUFFICIENT_FUNDS'].includes(error.code)) {
      return res.status(409).json({ message: error.message });
    }
    if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ message: 'This billing payment has already been recorded' });
    return next(error);
  }
}

async function getBillingFollowUps(req, res, next) {
  const id = validBillingId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Invalid bill ID' });
  try {
    if (!await getBillingById(id)) return res.status(404).json({ message: 'Bill not found' });
    return res.json(await listBillingFollowUps(id));
  } catch (error) {
    return next(error);
  }
}

async function postBillingFollowUp(req, res, next) {
  const id = validBillingId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Invalid bill ID' });
  const { followUp, error } = normalizeBillingFollowUp(req.body);
  if (error) return res.status(400).json({ message: error });
  try {
    const bill = await getBillingById(id);
    if (!bill) return res.status(404).json({ message: 'Bill not found' });
    if (Number(bill.balance_due) <= 0) {
      return res.status(409).json({ message: 'A follow-up can only be scheduled for a bill with an amount due' });
    }
    return res.status(201).json(await createBillingFollowUp(id, {
      ...followUp,
      created_by: req.adminUser.user_id
    }));
  } catch (requestError) {
    return next(requestError);
  }
}

async function patchBillingFollowUp(req, res, next) {
  const id = validBillingId(req.params.id);
  const followUpId = validBillingId(req.params.followUpId);
  if (!id || !followUpId) return res.status(400).json({ message: 'Bill or follow-up ID is invalid' });
  const status = req.body?.status;
  if (!['Pending', 'Completed', 'Cancelled'].includes(status)) {
    return res.status(400).json({ message: 'Select a valid follow-up status' });
  }
  try {
    const followUp = await updateBillingFollowUpStatus(id, followUpId, status);
    if (!followUp) return res.status(404).json({ message: 'Follow-up not found' });
    return res.json(followUp);
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getBillings,
  getBillingFollowUps,
  mapSelectedProducts,
  normalizeExchangeItems,
  normalizeBilling,
  normalizeBillingFollowUp,
  postOrderBill,
  postBillingFollowUp,
  postBillingPayment,
  patchBillingFollowUp,
  putBilling,
  postBilling,
  removeBilling,
  resolveSelectedProducts
};
