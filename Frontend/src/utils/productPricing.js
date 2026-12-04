import { roundCurrency } from "./currency.js";

function money(value) {
  return roundCurrency(Number(value));
}

function nonNegative(value, field) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) && parsed >= 0
    ? parsed
    : { error: `${field} must be a non-negative number.` };
}

export function calculatePriceForNetWeight(product, netGoldWeight) {
  const weight = Number(netGoldWeight);
  const rate = Number(product.gold_rate_per_gram);
  if (!Number.isFinite(weight) || weight <= 0 || !Number.isFinite(rate) || rate <= 0) {
    return { price: null, error: "A valid net weight and saved gold rate are required to recalculate this price." };
  }
  const grossWeight = Number(product.gross_weight);
  if (Number.isFinite(grossWeight) && grossWeight > 0 && weight > grossWeight) {
    return { price: null, error: "Net weight cannot exceed the product gross weight." };
  }

  const fields = {
    makingCharge: nonNegative(product.making_charge, "Making charge"),
    wastage: nonNegative(product.wastage, "Wastage"),
    stoneCharges: nonNegative(product.stone_charges, "Stone charges"),
    otherCharges: nonNegative(product.other_charges, "Other charges"),
    gstRate: nonNegative(product.gst_rate, "GST rate"),
    offer: nonNegative(product.offer, "Offer"),
    fixedDiscount: nonNegative(product.fixed_discount_amount, "Fixed discount")
  };
  const invalidField = Object.values(fields).find((value) => typeof value === "object");
  if (invalidField) return { price: null, error: invalidField.error };

  const goldValue = money(weight * rate);
  const makingValue = String(product.making_charge_type).toLowerCase() === "percentage"
    ? money(goldValue * fields.makingCharge / 100)
    : money(fields.makingCharge);
  const wastageWeight = String(product.wastage_type).toLowerCase() === "percentage"
    ? weight * fields.wastage / 100
    : fields.wastage;
  const wastageValue = money(wastageWeight * rate);
  const preTaxSubtotal = money(goldValue + makingValue + wastageValue + fields.stoneCharges + fields.otherCharges);
  const priceIncludesGst = Boolean(product.price_includes_gst);
  const initialTax = money(priceIncludesGst
    ? preTaxSubtotal * fields.gstRate / (100 + fields.gstRate)
    : preTaxSubtotal * fields.gstRate / 100);
  const preDiscountPrice = priceIncludesGst ? preTaxSubtotal : money(preTaxSubtotal + initialTax);
  const offerType = product.offer_type || (fields.offer > 0 ? "Percentage" : "None");
  let discount = 0;
  if (offerType === "Percentage") discount = preDiscountPrice * fields.offer / 100;
  else if (offerType === "Fixed Amount") discount = fields.fixedDiscount;
  else if (offerType !== "None") return { price: null, error: "The product has an invalid offer type." };

  return { price: money(preDiscountPrice - Math.min(discount, preDiscountPrice)), error: "" };
}
