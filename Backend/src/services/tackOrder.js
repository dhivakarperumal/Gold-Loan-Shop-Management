const MAX_ITEMS = 100;
const MAX_AMOUNT = 9999999999.99;

function text(value, field, maxLength, required = false) {
  if (typeof value !== "string") {
    return required ? { error: `${field} is required.` } : { value: "" };
  }
  const normalized = value.trim();
  if (required && !normalized) return { error: `${field} is required.` };
  if (normalized.length > maxLength) return { error: `${field} must be ${maxLength} characters or fewer.` };
  return { value: normalized };
}

function amount(value, field) {
  if (value === "" || value == null) return { value: 0 };
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > MAX_AMOUNT) {
    return { error: `${field} must be a valid non-negative amount.` };
  }
  return { value: Math.round((parsed + Number.EPSILON) * 100) / 100 };
}

function optionalWeight(value) {
  if (value == null || value === "") return { value: null };
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 999999999.999
    || Math.abs(parsed - Math.round(parsed * 1000) / 1000) > 0.0000001) {
    return { error: "Net weight must be positive and have no more than 3 decimal places." };
  }
  return { value: Math.round(parsed * 1000) / 1000 };
}

function normalizeTackOrder(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "Take order details are required." };
  }
  if (!body.customer || typeof body.customer !== "object" || Array.isArray(body.customer)) {
    return { error: "Customer details are required." };
  }
  const customer = {};
  const customerFields = [
    ["name", "Customer name", 150, true],
    ["phone", "Customer phone", 32, true],
    ["email", "Customer email", 254],
    ["city", "Customer city", 100],
    ["district", "Customer district", 100],
    ["state", "Customer state", 100],
    ["pincode", "Customer PIN code", 12],
    ["address", "Customer address", 500]
  ];
  for (const [field, label, maxLength, required] of customerFields) {
    const result = text(body.customer[field], label, maxLength, required);
    if (result.error) return result;
    customer[field] = result.value;
  }
  if (customer.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)) {
    return { error: "Customer email is invalid." };
  }

  let customerId = null;
  if (body.customer.customer_id != null && body.customer.customer_id !== "") {
    customerId = Number(body.customer.customer_id);
    if (!Number.isSafeInteger(customerId) || customerId < 1) {
      return { error: "Saved customer ID is invalid." };
    }
  }

  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > MAX_ITEMS) {
    return { error: `Add between 1 and ${MAX_ITEMS} products.` };
  }
  const items = [];
  for (const [index, rawItem] of body.items.entries()) {
    if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
      return { error: `Product ${index + 1} is invalid.` };
    }
    const productId = Number(rawItem.product_id);
    const quantity = Number(rawItem.quantity);
    if (!Number.isSafeInteger(productId) || productId < 1) {
      return { error: `Product ${index + 1} has an invalid ID.` };
    }
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10000) {
      return { error: `Product ${index + 1} quantity must be between 1 and 10,000.` };
    }
    const variantColor = text(rawItem.variant_color ?? "", `Product ${index + 1} color`, 100);
    const variantSize = text(rawItem.variant_size ?? "", `Product ${index + 1} size`, 100);
    const netWeight = optionalWeight(rawItem.net_gold_weight);
    if (variantColor.error || variantSize.error || netWeight.error) {
      return { error: variantColor.error || variantSize.error || netWeight.error };
    }
    items.push({
      product_id: productId,
      quantity,
      variant_color: variantColor.value,
      variant_size: variantSize.value,
      net_gold_weight: netWeight.value
    });
  }

  const gstRate = amount(body.gst_rate, "GST rate");
  if (gstRate.error || gstRate.value > 100) {
    return { error: "GST rate must be between 0 and 100." };
  }
  const discountType = body.discount_type || "Percent";
  if (!["Percent", "Fixed"].includes(discountType)) {
    return { error: "Discount type must be Percent or Fixed." };
  }
  const discountValue = amount(body.discount_value, "Discount");
  if (discountValue.error || (discountType === "Percent" && discountValue.value > 100)) {
    return { error: discountValue.error || "Percentage discount cannot exceed 100." };
  }
  const advanceAmount = amount(body.advance_amount, "Advance amount");
  if (advanceAmount.error) return advanceAmount;
  const gstIncluded = body.gst_included === true || body.gst_included === "true" || body.gst_included === 1;
  if (![true, false, "true", "false", 1, 0].includes(body.gst_included)) {
    return { error: "GST selection is invalid." };
  }

  return {
    value: {
      customer_id: customerId,
      customer,
      items,
      gst_included: gstIncluded,
      gst_rate: gstRate.value,
      discount_type: discountType,
      discount_value: discountValue.value,
      advance_amount: advanceAmount.value
    }
  };
}

function calculateTackOrderTotals(items, order) {
  if (items.some((item) => !Number.isFinite(item.total_price) || item.total_price < 0)) {
    return { code: "INVALID_TOTAL", error: "Product totals must be valid non-negative amounts." };
  }
  const subTotal = Math.round((items.reduce((sum, item) => sum + item.total_price, 0) + Number.EPSILON) * 100) / 100;
  const gstAmount = order.gst_included
    ? Math.round((subTotal * order.gst_rate / 100 + Number.EPSILON) * 100) / 100
    : 0;
  const requestedDiscount = order.discount_type === "Percent"
    ? subTotal * order.discount_value / 100
    : order.discount_value;
  const discountAmount = Math.round((Math.min(subTotal, requestedDiscount) + Number.EPSILON) * 100) / 100;
  const totalAmount = Math.round((subTotal + gstAmount - discountAmount + Number.EPSILON) * 100) / 100;
  if (subTotal > MAX_AMOUNT || totalAmount > MAX_AMOUNT) {
    return { code: "INVALID_TOTAL", error: "Take order total exceeds the supported amount." };
  }
  if (order.advance_amount > totalAmount) {
    return { error: "Advance amount cannot exceed the take order total." };
  }
  const paidAmount = order.advance_amount;
  const balanceDue = Math.round((totalAmount - paidAmount + Number.EPSILON) * 100) / 100;
  return {
    value: {
      sub_total: subTotal,
      gst_amount: gstAmount,
      discount_amount: discountAmount,
      total_amount: totalAmount,
      paid_amount: paidAmount,
      balance_due: balanceDue,
      payment_status: balanceDue === 0 ? "Paid" : paidAmount > 0 ? "Partial" : "Pending"
    }
  };
}

module.exports = { calculateTackOrderTotals, normalizeTackOrder };
