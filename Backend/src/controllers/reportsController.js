const { getReceiptSettings } = require('../modules/receiptSettingsModule');
const { getBillingReport, getDealerReport, getLoanReport } = require('../modules/reportsModule');
const { parseDateRange } = require('../utils/dateRange');

const LOAN_REPORT_TYPES = new Set(['all-loans', 'active-loans', 'pending-loans', 'overdue-loans', 'completed-loans']);
const LOAN_STATUSES = new Set(['Active', 'Pending', 'Processing', 'Suspended', 'Inactive', 'Completed']);
const DEALER_STATUSES = new Set(['Active', 'Inactive', 'On Hold']);
const BILLING_STATUSES = new Set(['Received', 'Refunded', 'Pending']);
const PAYMENT_METHODS = new Set(['Cash', 'UPI', 'Card', 'Bank Transfer', 'Cheque', 'Other']);
const MAX_SEARCH_LENGTH = 100;
const MAX_PAGE_SIZE = 100;

function readFilters(query) {
  const range = parseDateRange(query);
  if (range.error) return { error: range.error };
  const page = query.page == null ? 1 : Number(query.page);
  const limit = query.limit == null ? 25 : Number(query.limit);
  const search = query.search == null ? '' : query.search;
  const status = query.status == null ? '' : query.status;
  const paymentMethod = query.paymentMethod == null ? '' : query.paymentMethod;
  const shop = query.shop == null ? '' : query.shop;
  if (!Number.isSafeInteger(page) || page < 1
    || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    return { error: `Page must be positive and limit must be between 1 and ${MAX_PAGE_SIZE}` };
  }
  if (typeof search !== 'string' || search.length > MAX_SEARCH_LENGTH) {
    return { error: `Search must be ${MAX_SEARCH_LENGTH} characters or fewer` };
  }
  if (typeof status !== 'string' || typeof paymentMethod !== 'string' || typeof shop !== 'string') {
    return { error: 'Report filters are invalid' };
  }
  return {
    filters: {
      ...range,
      page,
      limit,
      search: search.trim(),
      status,
      paymentMethod,
      shop: shop.trim()
    }
  };
}

async function getReport(req, res, next) {
  const type = req.query.type;
  if (typeof type !== 'string' || (!LOAN_REPORT_TYPES.has(type) && type !== 'billing' && type !== 'dealers')) {
    return res.status(400).json({ message: 'Select a valid report type' });
  }
  const { filters, error } = readFilters(req.query);
  if (error) return res.status(400).json({ message: error });
  const validStatuses = type === 'billing'
    ? BILLING_STATUSES
    : type === 'dealers' ? DEALER_STATUSES : LOAN_STATUSES;
  if (filters.status && !validStatuses.has(filters.status)) {
    return res.status(400).json({ message: 'Select a valid report status' });
  }
  if (filters.paymentMethod && (type !== 'billing' || !PAYMENT_METHODS.has(filters.paymentMethod))) {
    return res.status(400).json({ message: 'Select a valid payment method' });
  }
  try {
    const settings = await getReceiptSettings();
    if (filters.shop && filters.shop !== settings.shopName) {
      return res.status(400).json({ message: 'The selected shop is not available in this report account' });
    }
    const report = type === 'billing'
      ? await getBillingReport(filters)
      : type === 'dealers'
        ? await getDealerReport(filters)
        : await getLoanReport(type, filters);
    return res.json({
      ...report,
      reportType: type,
      companyName: settings.shopName,
      shops: [settings.shopName]
    });
  } catch (requestError) {
    return next(requestError);
  }
}

module.exports = { getReport, readFilters };
