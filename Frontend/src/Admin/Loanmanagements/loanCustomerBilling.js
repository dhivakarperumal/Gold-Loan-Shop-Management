export function phoneDigits(value) {
  return String(value || "").replace(/\D/g, "");
}

function getBillingCustomers(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string" || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function getBillingOrdersForCustomer(billingOrders, customer) {
  const customerPhone = phoneDigits(customer.mobile);
  return billingOrders.filter((bill) => {
    if (customer.user_id != null && String(bill.user_id) === String(customer.user_id)) return true;
    return bill.user_id == null
      && Boolean(customerPhone)
      && getBillingCustomers(bill.customers).some((billingCustomer) => (
        phoneDigits(billingCustomer?.phone) === customerPhone
      ));
  });
}
