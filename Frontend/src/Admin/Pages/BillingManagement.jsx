import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FiArrowLeft, FiCalendar, FiChevronDown, FiChevronLeft, FiChevronRight, FiCheckCircle, FiDollarSign, FiDownload, FiEdit2, FiEye, FiFileText, FiGrid, FiImage, FiList, FiPlus, FiPrinter, FiRepeat, FiSave, FiSearch, FiTrash2, FiUpload, FiX } from "react-icons/fi";
import { toast } from "react-hot-toast";
import { Link, useLocation, useNavigate } from "react-router-dom";
import api from "../../api";
import DateRangeFilter from "../Components/DateRangeFilter";
import useGoldRates from "../../PrivateRouter/useGoldRates";
import { getReceiptSettings } from "./receiptSettings";
import { formatCompactCurrency, formatCurrency as currency, roundCurrency } from "../../utils/currency";
import { calculatePriceForNetWeight, findRateForMetalPurity } from "../../utils/productPricing";
import { getProductImageUrl } from "../../Components/Home/productDisplay";
import { downloadXlsx, readXlsxRows } from "../../utils/xlsxWorkbook";

const EMPTY_CUSTOMER = { name: "", phone: "", email: "", address: "" };
const EMPTY_PRODUCT = {
  product_id: "",
  product_name: "",
  category: "",
  purity: "",
  gross_weight: null,
  net_gold_weight: null,
  making_charge_type: "",
  making_charge: null,
  rate_per_gram: null,
  rate_unit: "gram",
  price: ""
};
const EMPTY_MANUAL_PRODUCT = {
  product_name_id: "",
  product_name: "",
  product_name_ta: "",
  category: "",
  metal_type: "Gold",
  purity: "",
  gross_weight: "",
  stone_weight: "0",
  making_charge_type: "Percentage",
  making_charge: "0",
  wastage_type: "Percentage",
  wastage: "0",
  rate_per_gram: ""
};
const EMPTY_EXCHANGE = { product_name: "", category: "", category_is_other: false, metal_type: "Gold", purity: "22K", weight: "", wastage_weight: "", rate_per_unit: "" };
const PURITY_LABELS = { "999": "24K", "916": "22K", "833": "20K", "750": "18K", "585": "14K" };
const PAYMENT_METHODS = ["Cash", "UPI", "Card", "Bank Transfer", "Cheque", "Other"];
const MOBILE_BILL_STEPS = [
  { id: "products", label: "Products", actionLabel: "Next: Payment Type" },
  { id: "payment", label: "Payment Type", actionLabel: "Next: Bill Summary" },
  { id: "summary", label: "Summary", actionLabel: "Next: Customer Details" },
  { id: "customer", label: "Customer" }
];
const BILL_IMPORT_HEADERS = [
  "Customer Name",
  "Customer Phone",
  "Customer Email",
  "Customer Address",
  "Product IDs (comma-separated)",
  "Payment Type",
  "Payment Method",
  "GST Rate (%)",
  "Discount Amount",
  "Exchange Items (JSON)"
];
const inputClass = "mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-[#008577] focus:ring-2 focus:ring-emerald-100";
const labelClass = "block text-xs font-semibold text-slate-600";

function decodeArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getProductImage(product) {
  return getProductImageUrl(product);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character]);
}

function formatWeight(value, unit = "") {
  if (value == null || value === "") return "—";
  const formatted = Number(value).toLocaleString("en-IN", { maximumFractionDigits: 3 });
  return unit ? `${formatted} ${unit}` : formatted;
}

function normalizeBillPayment(bill) {
  const totalAmount = roundCurrency(Math.max(0, Number(bill?.total_amount) || 0));
  const paidAmount = roundCurrency(Math.max(0, Math.min(Number(bill?.paid_amount) || 0, totalAmount)));
  const reportedBalance = Number(bill?.balance_due);
  const balanceDue = roundCurrency(Math.max(0, Math.min(
    Number.isFinite(reportedBalance) ? reportedBalance : totalAmount - paidAmount,
    totalAmount
  )));
  return { ...bill, total_amount: totalAmount, paid_amount: paidAmount, balance_due: balanceDue };
}

function formatMakingCharge(product) {
  if (product.making_charge == null || product.making_charge === "") return "—";
  const value = Number(product.making_charge);
  if (!Number.isFinite(value)) return "—";
  return product.making_charge_type === "Percentage" ? `${value}%` : currency(value);
}

function formatWastage(product) {
  if (product.wastage == null || product.wastage === "") return "—";
  const value = Number(product.wastage);
  if (!Number.isFinite(value)) return "—";
  if (String(product.wastage_type).toLowerCase() === "percentage") return `${value}%`;
  return String(product.wastage_type).toLowerCase() === "fixed amount" ? currency(value) : `${value} g`;
}

function getBillImportEntries(rows, catalogProducts) {
  if (!rows.length) throw new Error("The Excel template is empty.");
  const headers = rows[0].map((value) => String(value || "").trim().toLowerCase());
  const columnIndexes = new Map(headers.map((header, index) => [header, index]));
  const missingHeaders = BILL_IMPORT_HEADERS.slice(0, 5)
    .filter((header) => !columnIndexes.has(header.toLowerCase()));
  if (missingHeaders.length) {
    throw new Error(`Use the billing import template. Missing columns: ${missingHeaders.join(", ")}.`);
  }

  const activeProductIds = new Set(
    catalogProducts.filter((product) => product.status === "Active").map((product) => String(product.id))
  );
  const entries = [];
  const errors = [];
  rows.slice(1).forEach((row, index) => {
    const rowNumber = index + 2;
    if (row.every((value) => String(value ?? "").trim() === "")) return;
    const getValue = (header) => row[columnIndexes.get(header.toLowerCase())] ?? "";
    const name = String(getValue("Customer Name")).trim();
    const phone = String(getValue("Customer Phone")).trim();
    const email = String(getValue("Customer Email")).trim();
    const address = String(getValue("Customer Address")).trim();
    const productIds = String(getValue("Product IDs (comma-separated)"))
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    const paymentTypeText = String(getValue("Payment Type") || "FULL_PAYMENT")
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, "_");
    const paymentType = paymentTypeText === "EXCHANGE_GOLD" || paymentTypeText === "EXCHANGEGOLD"
      ? "EXCHANGE_GOLD"
      : paymentTypeText === "FULL_PAYMENT" || paymentTypeText === "FULLPAYMENT"
        ? "FULL_PAYMENT"
        : "";
    const paymentMethodText = String(getValue("Payment Method") || "Cash").trim().toLowerCase();
    const paymentMethod = PAYMENT_METHODS.find((method) => method.toLowerCase() === paymentMethodText) || "";
    const invalidProductIds = productIds.filter((id) => !/^\d+$/.test(id) || !activeProductIds.has(id));
    const gstText = String(getValue("GST Rate (%)")).trim();
    const discountText = String(getValue("Discount Amount")).trim();
    const gstRate = gstText ? Number(gstText) : 0;
    const discountAmount = discountText ? Number(discountText) : 0;
    let exchanges = [];
    const exchangesText = String(getValue("Exchange Items (JSON)") || "").trim();

    if (exchangesText) {
      try {
        exchanges = JSON.parse(exchangesText);
      } catch {
        errors.push(`Row ${rowNumber}: Exchange Items must contain valid JSON.`);
        return;
      }
    }

    if (!name || !phone) errors.push(`Row ${rowNumber}: Customer Name and Customer Phone are required.`);
    if (name.length > 150 || phone.length > 32 || email.length > 254 || address.length > 500) {
      errors.push(`Row ${rowNumber}: Customer details exceed the allowed field lengths.`);
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.push(`Row ${rowNumber}: Customer Email is invalid.`);
    }
    if (productIds.length === 0 || productIds.length > 100) {
      errors.push(`Row ${rowNumber}: Enter between 1 and 100 active Product IDs.`);
    } else if (invalidProductIds.length) {
      errors.push(`Row ${rowNumber}: Invalid or inactive Product IDs: ${invalidProductIds.join(", ")}.`);
    }
    if (!paymentType) errors.push(`Row ${rowNumber}: Payment Type must be FULL_PAYMENT or EXCHANGE_GOLD.`);
    if (!paymentMethod) errors.push(`Row ${rowNumber}: Payment Method must be ${PAYMENT_METHODS.join(", ")}.`);
    if (!Number.isFinite(gstRate) || gstRate < 0 || gstRate > 100) {
      errors.push(`Row ${rowNumber}: GST Rate must be between 0 and 100.`);
    }
    if (!Number.isFinite(discountAmount) || discountAmount < 0) {
      errors.push(`Row ${rowNumber}: Discount Amount must be zero or more.`);
    }
    if (!Array.isArray(exchanges)) errors.push(`Row ${rowNumber}: Exchange Items must be a JSON array.`);
    if (paymentType === "EXCHANGE_GOLD" && (!Array.isArray(exchanges) || exchanges.length === 0)) {
      errors.push(`Row ${rowNumber}: EXCHANGE_GOLD requires Exchange Items JSON.`);
    }
    if (paymentType === "FULL_PAYMENT" && Array.isArray(exchanges) && exchanges.length > 0) {
      errors.push(`Row ${rowNumber}: Exchange Items require EXCHANGE_GOLD payment type.`);
    }

    if (!name || !phone || name.length > 150 || phone.length > 32 || email.length > 254
      || address.length > 500 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      || !paymentType || !paymentMethod || invalidProductIds.length || !productIds.length
      || productIds.length > 100 || !Number.isFinite(gstRate) || gstRate < 0 || gstRate > 100
      || !Number.isFinite(discountAmount) || discountAmount < 0 || !Array.isArray(exchanges)
      || (paymentType === "EXCHANGE_GOLD" && exchanges.length === 0)
      || (paymentType === "FULL_PAYMENT" && exchanges.length > 0)) return;

    entries.push({
      rowNumber,
      payload: {
        customers: [{ name, phone, email, address }],
        products: productIds.map((productId) => ({ product_id: Number(productId) })),
        payment_type: paymentType,
        payment_method: paymentMethod,
        gst_rate: gstRate,
        discount_amount: discountAmount,
        exchanges
      }
    });
  });

  if (errors.length) {
    throw new Error(`Fix these Excel rows before importing:\n${errors.slice(0, 8).join("\n")}${errors.length > 8 ? `\nAnd ${errors.length - 8} more issue(s).` : ""}`);
  }
  if (!entries.length) throw new Error("No bill rows with customer and product details were found.");
  return entries;
}

function resolveProductDetails(product, metalRates, activeRateSet, preferActiveRate = false) {
  const metalType = product.metal_type || "Gold";
  const rate = findItemRate(metalRates, metalType, product.purity);
  const storedMakingCharge = Number(product.making_charge);
  const defaultMakingCharge = Number(rate?.making_charge_value ?? activeRateSet?.making_charge_value);
  const useRateMakingCharge = (!Number.isFinite(storedMakingCharge) || storedMakingCharge === 0)
    && Number.isFinite(defaultMakingCharge)
    && defaultMakingCharge > 0;
  const storedRate = Number(product.rate_per_gram);
  const activeRate = Number(rate?.rate_per_unit ?? rate?.rate_per_gram);
  const useActiveRate = preferActiveRate && Number.isFinite(activeRate) && activeRate > 0;
  return {
    ...product,
    making_charge_type: useRateMakingCharge
      ? rate?.making_charge_type || activeRateSet?.making_charge_type
      : product.making_charge_type || rate?.making_charge_type || activeRateSet?.making_charge_type || "",
    making_charge: useRateMakingCharge ? defaultMakingCharge : product.making_charge,
    rate_per_gram: useActiveRate
      ? activeRate
      : Number.isFinite(storedRate) && storedRate > 0
        ? storedRate
        : Number.isFinite(activeRate) && activeRate > 0 ? activeRate : null,
    rate_unit: useActiveRate
      ? rate?.rate_unit || product.rate_unit || "gram"
      : Number.isFinite(storedRate) && storedRate > 0
        ? product.rate_unit || "gram"
      : rate?.rate_unit || product.rate_unit || "gram"
  };
}

function TextField({ label, value, onChange, type = "text", required = false, requiredIndicator = required, placeholder = "", min, step, readOnly = false }) {
  return (
    <label className={labelClass}>
      {label}{requiredIndicator && <span className="ml-1 text-rose-500">*</span>}
      <input
        className={inputClass}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
        placeholder={placeholder}
        min={min}
        step={step}
        readOnly={readOnly}
      />
    </label>
  );
}

function findItemRate(metalRates, metalType, purity) {
  return findRateForMetalPurity(metalRates, metalType, purity);
}

function createManualProductDraft(metalRates = []) {
  const rate = metalRates.find((item) => item.metal_type === "Gold") || metalRates[0];
  if (!rate) return { ...EMPTY_MANUAL_PRODUCT };
  return {
    ...EMPTY_MANUAL_PRODUCT,
    metal_type: rate.metal_type,
    purity: rate.metal_type === "Gold" ? PURITY_LABELS[rate.purity] || rate.purity : rate.purity,
    rate_per_gram: String(rate.rate_per_unit ?? rate.rate_per_gram ?? "")
  };
}

function ItemFields({ item, onChange, onCategorySelect, onMetalSelect, categories, metalRates, exchange = false }) {
  const selectedMetalRates = exchange
    ? metalRates.filter((rate) => rate.metal_type.toLowerCase() === item.metal_type.toLowerCase())
    : [];
  const purityLabel = (purity) => item.metal_type === "Gold"
    ? PURITY_LABELS[purity] || purity
    : purity;
  const purityOptions = exchange
    ? [...new Set(selectedMetalRates.map((rate) => purityLabel(rate.purity)))]
    : ["24K", "22K", "18K"];
  const selectedMetalRate = selectedMetalRates.find((rate) => (
    purityLabel(rate.purity).toLowerCase() === item.purity.toLowerCase()
  ));
  const weightUnit = selectedMetalRate?.rate_unit === "carat" ? "carat" : "g";
  const rateUnit = selectedMetalRate?.rate_unit || "gram";
  const dailyRate = Number(selectedMetalRate?.rate_per_unit ?? selectedMetalRate?.rate_per_gram) || 0;
  const enteredRate = Number(item.rate_per_unit) || 0;
  const weight = Math.round((Number(item.weight) || 0) * 1000) / 1000;
  const wastageWeight = Math.round((Number(item.wastage_weight) || 0) * 1000) / 1000;
  const netWeight = Math.round(Math.max(0, weight - wastageWeight) * 1000) / 1000;
  const exchangeAmount = roundCurrency(netWeight * enteredRate);

  return (
    <div className={`grid gap-3 md:grid-cols-2 ${exchange ? "xl:grid-cols-4" : "xl:grid-cols-4"}`}>
      {!exchange && <TextField label="Product Name" value={item.product_name} onChange={(value) => onChange("product_name", value)} required placeholder="Enter product name" />}
      {exchange ? (
        <div>
          <label className={labelClass}>
            Category<span className="ml-1 text-rose-500">*</span>
            <select
              className={inputClass}
              value={item.category_is_other ? "__other__" : item.category}
              onChange={(event) => {
                const isOther = event.target.value === "__other__";
                onCategorySelect(event.target.value, isOther);
              }}
              required={!item.category_is_other}
            >
              <option value="">Choose category</option>
              {categories.map((category) => <option key={category.id || category.name} value={category.name}>{category.name}</option>)}
              <option value="__other__">Other</option>
            </select>
          </label>
          {item.category_is_other && (
            <input
              className={inputClass}
              value={item.category}
              onChange={(event) => onChange("category", event.target.value)}
              required
              maxLength={100}
              placeholder="Enter category"
              aria-label="Enter other category"
            />
          )}
        </div>
      ) : (
        <TextField label="Category" value={item.category} onChange={(value) => onChange("category", value)} required placeholder="e.g. Necklace" />
      )}
      {exchange && (
        <label className={labelClass}>
          Metal Type<span className="ml-1 text-rose-500">*</span>
          <select
            className={inputClass}
            value={item.metal_type}
            onChange={(event) => {
              const selectedRates = metalRates.filter((rate) => rate.metal_type === event.target.value);
              const firstRate = selectedRates[0];
              const nextPurity = firstRate
                ? event.target.value === "Gold" ? PURITY_LABELS[firstRate.purity] || firstRate.purity : firstRate.purity
                : "";
              onMetalSelect(event.target.value, nextPurity);
            }}
            required
          >
            {[...new Set(metalRates.map((rate) => rate.metal_type))].map((metalType) => (
              <option key={metalType} value={metalType}>{metalType}</option>
            ))}
          </select>
        </label>
      )}
      <label className={labelClass}>
        {item.metal_type || "Gold"} Purity<span className="ml-1 text-rose-500">*</span>
        <select className={inputClass} value={item.purity} onChange={(event) => {
          onChange("purity", event.target.value);
          if (exchange) onChange("rate_per_unit", "");
        }} required disabled={exchange && purityOptions.length === 0}>
          {purityOptions.length === 0 && <option value="">No active purity rates</option>}
          {purityOptions.map((purity) => <option key={purity}>{purity}</option>)}
        </select>
      </label>
      {exchange ? (
        <>
          <TextField label={`${item.metal_type || "Gold"} Weight (${weightUnit})`} type="number" value={item.weight} onChange={(value) => onChange("weight", value)} required min="0" step="0.001" placeholder="Enter weight" />
          <TextField label={`${item.metal_type || "Gold"} Wastage Weight (${weightUnit})`} type="number" value={item.wastage_weight} onChange={(value) => onChange("wastage_weight", value)} min="0" step="0.001" placeholder="0.000" />
          <TextField label={`Net Weight (${weightUnit})`} type="number" value={weight > 0 ? netWeight.toFixed(3) : ""} onChange={() => {}} readOnly placeholder="Calculated weight" />
          <TextField
            label={`Rate (₹ / ${rateUnit})`}
            type="number"
            value={item.rate_per_unit ?? ""}
            onChange={(value) => onChange("rate_per_unit", value)}
            required
            min="1"
            step="1"
            placeholder={dailyRate ? `Daily rate: ${dailyRate} (editable)` : "Enter rate manually"}
          />
          <TextField label="Exchange Amount (₹)" type="number" value={weight > 0 && enteredRate > 0 ? String(exchangeAmount) : ""} onChange={() => {}} readOnly placeholder="Calculated from rate" />
        </>
      ) : (
        <TextField label="Unit Price (₹)" type="number" value={item.price} onChange={(value) => onChange("price", value)} required min="0" step="1" placeholder="0" />
      )}
    </div>
  );
}

function CatalogProductOption({ product, selected, onClick, onAdd, displayPrice, selectable = true }) {
  const image = getProductImage(product);
  const savedPrice = Number(product.final_selling_price) > 0
    ? Number(product.final_selling_price)
    : Number(product.offer_price) > 0
      ? Number(product.offer_price)
      : Number(product.mrp || 0);
  const price = displayPrice === undefined ? savedPrice : displayPrice;
  const priceLabel = price == null ? "Current rate unavailable" : currency(price);

  if (onAdd) {
    const metalAndPurity = [product.metal_type, product.purity].filter(Boolean).join(" / ");
    const imageContent = image ? (
      <img
        src={image}
        alt={product.name || "Product"}
        className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
        loading="lazy"
        onError={(event) => { event.currentTarget.style.display = "none"; }}
      />
    ) : (
      <span className="flex h-full items-center justify-center font-serif text-5xl text-[#b08d57]/50">
        {(product.name || "P").charAt(0)}
      </span>
    );
    const detailsContent = (
      <span className="flex min-w-0 flex-1 items-start justify-between gap-2 text-left">
        <span className="min-w-0">
          <span className="block truncate text-sm font-bold text-slate-800" title={product.name || "Unnamed product"}>
            {product.name || "Unnamed product"}
          </span>
          <span className="mt-0.5 block truncate text-[10px] text-slate-500">
            Product ID: {product.product_code || product.id}
          </span>
        </span>
        <span className="min-w-0 shrink text-right">
          <span className="block text-[9px] font-medium text-slate-500">Price</span>
          <span className="block truncate text-[11px] font-extrabold text-[#14534a] sm:text-xs">{priceLabel}</span>
        </span>
      </span>
    );
    return (
      <article className={`group flex h-full min-w-0 flex-col overflow-hidden rounded-xl border border-white bg-white shadow-[0_5px_16px_rgba(26,67,55,0.08)] ring-1 ring-slate-200/70 transition sm:flex-row sm:items-center sm:rounded-none sm:border-0 sm:border-b sm:shadow-none sm:ring-0 ${selected ? "ring-emerald-300" : ""}`}>
        {selectable ? (
          <button
            type="button"
            onClick={onClick}
            aria-pressed={selected}
            aria-label={`Select ${product.name}`}
            className="relative block aspect-[4/3] w-full overflow-hidden bg-gradient-to-br from-amber-50 via-stone-100 to-teal-50 sm:aspect-auto sm:h-12 sm:w-12 sm:shrink-0 sm:rounded-lg"
          >
            {imageContent}
          </button>
        ) : (
          <div className="relative block aspect-[4/3] w-full overflow-hidden bg-gradient-to-br from-amber-50 via-stone-100 to-teal-50 sm:aspect-auto sm:h-12 sm:w-12 sm:shrink-0 sm:rounded-lg">
            {imageContent}
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col p-2.5 sm:flex-row sm:items-center sm:gap-3">
          {selectable ? (
            <button type="button" onClick={onClick} aria-pressed={selected} className="min-w-0 flex-1">
              {detailsContent}
            </button>
          ) : detailsContent}
          <div className="mt-2 flex items-center justify-between gap-2 sm:mt-0">
            <div className="min-w-0">
              <p className="text-[9px] font-medium text-slate-500">Metal / Purity</p>
              <p className="truncate text-[11px] font-semibold text-slate-700" title={metalAndPurity}>
                {metalAndPurity || "Not specified"}
              </p>
            </div>
            <button
              type="button"
              onClick={onAdd}
              aria-label={`Add ${product.name || "product"} to bill`}
              title="Add to bill"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#14534a] text-white shadow-sm transition hover:bg-[#0f4039] hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14534a]"
            >
              <FiPlus size={17} aria-hidden="true" />
            </button>
          </div>
        </div>
      </article>
    );
  }

  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onClick}
      className={`flex min-w-0 w-full flex-col items-stretch gap-2 rounded-lg border border-slate-100 p-2.5 text-left hover:bg-emerald-50 sm:flex-row sm:items-center sm:gap-3 sm:rounded-none sm:border-0 sm:border-b sm:px-3 sm:py-2.5 sm:last:border-b-0 ${selected ? "bg-emerald-50 text-[#00695C]" : "text-slate-700"}`}
    >
      <span className="relative flex h-20 w-full shrink-0 items-center justify-center overflow-hidden rounded-md border border-slate-200 bg-slate-50 text-slate-300 sm:h-12 sm:w-12 sm:rounded-lg">
        <FiImage size={18} aria-hidden="true" />
        {image && (
          <img
            src={image}
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
            onError={(event) => { event.currentTarget.style.display = "none"; }}
          />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{product.name}</span>
        <span className="mt-0.5 block truncate text-xs text-slate-500">
          {product.category || "Uncategorized"} · {product.purity || "Purity not set"}
        </span>
        <span className="mt-0.5 block text-xs font-semibold text-[#00695C]">{priceLabel}</span>
      </span>
    </button>
  );
}

function CatalogProductFields({ product, catalogProducts, loading, onSelect, onAdd, getProductPrice, selectionId }) {
  const [selectionMode, setSelectionMode] = useState("select");
  const [searchTerm, setSearchTerm] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [catalogOpen, setCatalogOpen] = useState(false);
  const selectedProduct = catalogProducts.find(
    (catalogProduct) => String(catalogProduct.id) === product.product_id
  );
  const categories = [...new Set(catalogProducts
    .map((catalogProduct) => String(catalogProduct.category || "").trim())
    .filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
  const filteredProducts = catalogProducts.filter((catalogProduct) =>
    (categoryFilter === "ALL" || String(catalogProduct.category || "").trim() === categoryFilter)
    && [catalogProduct.name, catalogProduct.category, catalogProduct.purity, catalogProduct.product_code]
      .some((value) => String(value || "").toLowerCase().includes(searchTerm.trim().toLowerCase()))
  );

  return (
    <div className="min-w-[280px] space-y-2">
      <div className="hidden sm:block">
        <div>
          <span className={labelClass}>
            Choose Existing Product<span className="ml-1 text-rose-500">*</span>
          </span>
          <div className="mt-2 flex w-full rounded-lg border border-slate-200 bg-slate-50 p-1" role="group" aria-label="Product selection method">
            {[
              { value: "select", label: "Select" },
              { value: "search", label: "Search" }
            ].map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setSelectionMode(option.value)}
                aria-pressed={selectionMode === option.value}
                className={`flex-1 rounded-md px-4 py-2 text-xs font-semibold transition ${selectionMode === option.value ? "bg-[#00695C] text-white shadow-sm" : "text-slate-600 hover:bg-white"}`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        {selectionMode === "select" ? (
          <div>
            <span className={labelClass}>Select from catalog</span>
            <button
              type="button"
              className={`${inputClass} flex items-center gap-3 text-left`}
              aria-expanded={catalogOpen}
              aria-controls={`catalog-options-${selectionId}`}
              disabled={loading}
              onClick={() => setCatalogOpen((open) => !open)}
            >
              {selectedProduct ? (
                <>
                  <span className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-slate-200 bg-slate-50 text-slate-300">
                    <FiImage size={16} aria-hidden="true" />
                    {getProductImage(selectedProduct) && (
                      <img
                        src={getProductImage(selectedProduct)}
                        alt=""
                        className="absolute inset-0 h-full w-full object-cover"
                        onError={(event) => { event.currentTarget.style.display = "none"; }}
                      />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{selectedProduct.name}</span>
                    <span className="block truncate text-xs font-normal text-slate-500">
                      {selectedProduct.category || "Uncategorized"} · {selectedProduct.purity || "Purity not set"}
                    </span>
                  </span>
                </>
              ) : (
                <span className="min-w-0 flex-1 font-normal text-slate-500">
                  {loading ? "Loading products..." : "Choose a catalog product"}
                </span>
              )}
              <FiChevronDown className={`shrink-0 transition-transform ${catalogOpen ? "rotate-180" : ""}`} aria-hidden="true" />
            </button>
            {catalogOpen && (
              <div className="mt-2 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
                <label className="relative block border-b border-slate-100 p-2">
                  <FiSearch className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                  <span className="sr-only">Search catalog products</span>
                  <input
                    className={`${inputClass} mt-0 pl-9`}
                    type="search"
                    value={searchTerm}
                    onChange={(event) => setSearchTerm(event.target.value)}
                    placeholder="Search products..."
                    autoComplete="off"
                  />
                </label>
                <div id={`catalog-options-${selectionId}`} className="grid max-h-64 grid-cols-2 gap-2 overflow-y-auto p-2 sm:grid-cols-1 sm:gap-0 sm:p-0" role="group" aria-label="Catalog products">
                  {filteredProducts.length > 0 ? filteredProducts.map((catalogProduct) => (
                    <CatalogProductOption
                      key={catalogProduct.id}
                      product={catalogProduct}
                      displayPrice={getProductPrice?.(catalogProduct)}
                      selected={String(catalogProduct.id) === product.product_id}
                      onClick={() => onSelect(String(catalogProduct.id))}
                      onAdd={() => onAdd(String(catalogProduct.id))}
                    />
                  )) : (
                    <p className="px-3 py-4 text-sm text-slate-500" role="status">
                      {loading ? "Loading products..." : "No catalog products found."}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div>
            <label className={labelClass} htmlFor={`product-search-${selectionId}`}>
              Search catalog
              <span className="relative block">
                <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <input
                  id={`product-search-${selectionId}`}
                  className={`${inputClass} pl-9`}
                  type="search"
                  value={searchTerm}
                  onChange={(event) => setSearchTerm(event.target.value)}
                  disabled={loading}
                  placeholder={loading ? "Loading products..." : "Search by name, category, purity, or SKU"}
                  autoComplete="off"
                />
              </span>
            </label>
            {searchTerm.trim() && (
              <div className="mt-2 grid max-h-56 grid-cols-2 gap-2 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 shadow-sm sm:grid-cols-1 sm:gap-0 sm:p-0" role="group" aria-label="Matching catalog products">
                {filteredProducts.length > 0 ? filteredProducts.map((catalogProduct) => (
                  <CatalogProductOption
                    key={catalogProduct.id}
                    product={catalogProduct}
                    displayPrice={getProductPrice?.(catalogProduct)}
                    selected={String(catalogProduct.id) === product.product_id}
                    onClick={() => onSelect(String(catalogProduct.id))}
                    onAdd={() => onAdd(String(catalogProduct.id))}
                  />
                )) : (
                  <p className="px-3 py-3 text-sm text-slate-500" role="status">No matching catalog products.</p>
                )}
              </div>
            )}
            {!searchTerm.trim() && product.product_id && (
              <p className="mt-2 text-xs text-slate-500">
                Selected: {product.product_name}. Search above to choose a different product.
              </p>
            )}
          </div>
        )}
      </div>
      <div className="space-y-3 sm:hidden">
        <label className="relative block" htmlFor={`mobile-product-search-${selectionId}`}>
          <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <span className="sr-only">Search products</span>
          <input
            id={`mobile-product-search-${selectionId}`}
            className={`${inputClass} pl-9`}
            type="search"
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            disabled={loading}
            placeholder={loading ? "Loading products..." : "Search products"}
            autoComplete="off"
          />
        </label>
        <label className="block text-xs font-semibold text-slate-600" htmlFor={`mobile-product-category-${selectionId}`}>
          Category
          <select
            id={`mobile-product-category-${selectionId}`}
            className={inputClass}
            value={categoryFilter}
            onChange={(event) => setCategoryFilter(event.target.value)}
            disabled={loading}
          >
            <option value="ALL">All categories</option>
            {categories.map((category) => <option key={category} value={category}>{category}</option>)}
          </select>
        </label>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:hidden" role="group" aria-label="Catalog products">
        {loading ? (
          <p className="col-span-2 py-4 text-center text-sm text-slate-500" role="status">Loading products...</p>
        ) : filteredProducts.length > 0 ? filteredProducts.map((catalogProduct) => (
          <CatalogProductOption
            key={catalogProduct.id}
            product={catalogProduct}
            displayPrice={getProductPrice?.(catalogProduct)}
            selected={false}
            selectable={false}
            onAdd={() => onAdd(String(catalogProduct.id))}
          />
        )) : (
          <p className="col-span-2 py-4 text-center text-sm text-slate-500" role="status">No products match your filters.</p>
        )}
      </div>
    </div>
  );
}

export default function BillingManagement() {
  const location = useLocation();
  const navigate = useNavigate();
  const createdTakeOrderBill = location.state?.createdTakeOrderBill;
  const initialTakeOrderBill = location.state?.tackOrderToBill || null;
  const initialTakeOrderCustomer = initialTakeOrderBill?.customer;
  const initialTakeOrderItems = decodeArray(initialTakeOrderBill?.items).map((item) => ({
    ...item,
    product_id: String(item.product_id || ""),
    quantity: Number(item.quantity) || 1,
    price: Number(item.total_price) || 0
  }));
  const initialTakeOrderTaxable = Number(initialTakeOrderBill?.sub_total) - Number(initialTakeOrderBill?.discount_amount || 0);
  const initialTakeOrderGstRate = Number(initialTakeOrderBill?.gst_amount) > 0 && initialTakeOrderTaxable > 0
    ? String(Math.round((Number(initialTakeOrderBill.gst_amount) / initialTakeOrderTaxable) * 10000) / 100)
    : "0";
  const reportBillId = useMemo(() => new URLSearchParams(window.location.search).get("billId"), []);
  const [bills, setBills] = useState([]);
  const [dateRange, setDateRange] = useState({ preset: "all", startDate: "", endDate: "" });
  const [loading, setLoading] = useState(true);
  const [categories, setCategories] = useState([]);
  const [metals, setMetals] = useState([]);
  const { current: currentGoldRates } = useGoldRates();
  const [catalogProducts, setCatalogProducts] = useState([]);
  const [catalogProductDetails, setCatalogProductDetails] = useState([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const importFileRef = useRef(null);
  const [showForm, setShowForm] = useState(() => Boolean(initialTakeOrderBill)
    || location.pathname.endsWith("/new")
    || /\/billings\/[^/]+\/edit$/.test(location.pathname)
    || new URLSearchParams(window.location.search).get("new") === "1");
  const [mobileBillStep, setMobileBillStep] = useState("products");
  const billingFormRef = useRef(null);
  const paymentSectionRef = useRef(null);
  const [takeOrderBilling, setTakeOrderBilling] = useState(() => initialTakeOrderBill);
  const [editingBillId, setEditingBillId] = useState(null);
  const [viewingBill, setViewingBill] = useState(() => createdTakeOrderBill || null);
  const [collectingBill, setCollectingBill] = useState(null);
  const [paymentSaving, setPaymentSaving] = useState(false);
  const [paymentForm, setPaymentForm] = useState({
    amount: "",
    account_id: "",
    payment_date: new Date().toLocaleDateString("en-CA"),
    payment_method: "Cash",
    reference_number: "",
    idempotency_key: ""
  });
  const [billSearch, setBillSearch] = useState("");
  const [paymentFilter, setPaymentFilter] = useState("ALL");
  const [billView, setBillView] = useState("list");
  const [currentPage, setCurrentPage] = useState(1);
  const billsPerPage = 10;
  const [todayKey] = useState(() => new Date().toLocaleDateString("en-CA"));
  const [customers, setCustomers] = useState(() => (
    initialTakeOrderCustomer && typeof initialTakeOrderCustomer === "object"
      ? [{
        ...EMPTY_CUSTOMER,
        ...initialTakeOrderCustomer,
        customer_id: initialTakeOrderCustomer.customer_id ? String(initialTakeOrderCustomer.customer_id) : ""
      }]
      : [{ ...EMPTY_CUSTOMER }]
  ));
  const [registeredCustomers, setRegisteredCustomers] = useState([]);
  const [registeredCustomersLoading, setRegisteredCustomersLoading] = useState(true);
  const [products, setProducts] = useState(() => initialTakeOrderItems);
  const [productToAdd, setProductToAdd] = useState({ ...EMPTY_PRODUCT });
  const [productEntryMode, setProductEntryMode] = useState("catalog");
  const [manualProduct, setManualProduct] = useState(() => createManualProductDraft(currentGoldRates?.rates || []));
  const [billingProductNames, setBillingProductNames] = useState([]);
  const [gstRateInput, setGstRateInput] = useState(initialTakeOrderGstRate);
  const [taxMode, setTaxMode] = useState("exclusive");
  const [discountInput, setDiscountInput] = useState(() => (
    initialTakeOrderBill ? String(Number(initialTakeOrderBill.discount_amount) || 0) : ""
  ));
  const [cashCollectedInput, setCashCollectedInput] = useState("");
  const [cashCollectedManuallyEdited, setCashCollectedManuallyEdited] = useState(false);
  const [exchanges, setExchanges] = useState([]);
  const [paymentType, setPaymentType] = useState("FULL_PAYMENT");
  const [paymentMethod, setPaymentMethod] = useState("Cash");
  const mobileBillStepIndex = MOBILE_BILL_STEPS.findIndex((step) => step.id === mobileBillStep);
  const mobileStepVisibility = (step) => mobileBillStep === step ? "" : "hidden lg:block";
  const changeMobileBillStep = (step) => {
    setMobileBillStep(step);
    billingFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const goToNextMobileBillStep = () => {
    if (mobileBillStep === "products" && products.length === 0) {
      toast.error("Add at least one product.");
      return;
    }
    if (mobileBillStep === "payment") {
      const invalidPaymentField = paymentSectionRef.current?.querySelector(":invalid");
      if (invalidPaymentField) {
        invalidPaymentField.reportValidity();
        return;
      }
    }
    const nextStep = MOBILE_BILL_STEPS[mobileBillStepIndex + 1];
    if (nextStep) changeMobileBillStep(nextStep.id);
  };

  useEffect(() => {
    if (!createdTakeOrderBill && !initialTakeOrderBill) return;
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
  }, [createdTakeOrderBill, initialTakeOrderBill, location.pathname, location.search, navigate]);

  useEffect(() => {
    const isDedicatedNewRoute = location.pathname.endsWith("/billings/new");
    const isDedicatedEditRoute = /\/billings\/[^/]+\/edit$/.test(location.pathname);
    if (isDedicatedNewRoute) {
      resetForm();
      setShowForm(true);
    } else if (isDedicatedEditRoute) {
      setShowForm(true);
      const billFromNavigation = location.state?.billToEdit;
      if (billFromNavigation) {
        editBill(billFromNavigation);
      } else {
        const billId = location.pathname.split("/").at(-2);
        api.get("/billings")
          .then(({ data }) => {
            const bill = (Array.isArray(data) ? data : []).find((item) => String(item.id) === String(billId));
            if (bill?.id) editBill(bill);
            else {
              toast.error("This bill could not be found.");
              navigate("/admin/billings", { replace: true });
            }
          })
          .catch((error) => {
            console.error("Failed to load bill for editing:", error);
            toast.error("Could not load this bill.");
            navigate("/admin/billings", { replace: true });
          });
      }
    } else if (!initialTakeOrderBill) {
      setShowForm(false);
    }
  }, [location.pathname]);

  const metalRates = useMemo(
    () => currentGoldRates?.rates || [],
    [currentGoldRates]
  );
  const manualMetalTypes = [...new Set([
    ...metals.filter((metal) => metal.status === "Active").map((metal) => metal.name),
    ...metalRates.map((rate) => rate.metal_type)
  ].filter(Boolean))];
  const manualPurityOptions = [...new Set([
    ...metals
      .filter((metal) => metal.status === "Active" && metal.name === manualProduct.metal_type)
      .flatMap((metal) => String(metal.purity || "").split(",").map((purity) => purity.trim()).filter(Boolean)),
    ...metalRates
      .filter((rate) => rate.metal_type === manualProduct.metal_type)
      .map((rate) => rate.purity)
  ].map((purity) => manualProduct.metal_type === "Gold" ? PURITY_LABELS[purity] || purity : purity))];
  const hasStoredMedia = (value) => (
    Array.isArray(value)
      ? value.length > 0
      : Boolean(typeof value === "string" && value.trim() && value.trim() !== "[]")
  );
  const getProductWithCatalogDetails = (product) => {
    const catalogProduct = catalogProductDetails.find((item) => (
      (product.product_id && String(item.id) === String(product.product_id))
      || (!product.manual_entry && !product.product_id && product.product_name
        && String(item.name || "").trim().toLowerCase() === String(product.product_name).trim().toLowerCase())
    ));
    const useCatalogMakingCharge = !(Number(product.making_charge) > 0)
      && Number(catalogProduct?.making_charge) > 0;
    const catalogRate = Number(catalogProduct?.gold_rate_per_gram);
    return resolveProductDetails({
      ...product,
      images: hasStoredMedia(product.images) ? product.images : catalogProduct?.images,
      variants: hasStoredMedia(product.variants) ? product.variants : catalogProduct?.variants,
      metal_type: product.metal_type || catalogProduct?.metal_type,
      gross_weight: product.gross_weight ?? catalogProduct?.gross_weight,
      stone_weight: product.stone_weight ?? catalogProduct?.stone_weight,
      net_gold_weight: product.net_gold_weight ?? catalogProduct?.net_gold_weight,
      making_charge_type: useCatalogMakingCharge
        ? catalogProduct.making_charge_type
        : product.making_charge_type || catalogProduct?.making_charge_type,
      making_charge: useCatalogMakingCharge
        ? catalogProduct.making_charge
        : product.making_charge ?? catalogProduct?.making_charge,
      wastage_type: product.wastage_type || catalogProduct?.wastage_type,
      wastage: product.wastage ?? catalogProduct?.wastage,
      rate_per_gram: Number(product.rate_per_gram) > 0
        ? product.rate_per_gram
        : Number.isFinite(catalogRate) && catalogRate > 0
          ? catalogRate
          : product.rate_per_gram ?? catalogProduct?.gold_rate_per_gram,
      rate_unit: product.rate_unit || catalogProduct?.rate_unit
    }, metalRates, currentGoldRates);
  };

  const loadBills = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get("/billings", {
        params: { startDate: dateRange.startDate, endDate: dateRange.endDate }
      });
      if (!Array.isArray(response.data)) throw new Error("The server returned an invalid bills list.");
      setBills(response.data.map(normalizeBillPayment));
      if (reportBillId) {
        const reportBill = response.data.find((item) => String(item.id) === reportBillId);
        if (reportBill) setViewingBill(normalizeBillPayment(reportBill));
      }
    } catch (error) {
      console.error("Failed to load bills:", error);
      toast.error(error.response?.data?.message || error.message || "Could not load bills.");
    } finally {
      setLoading(false);
    }
  }, [dateRange.startDate, dateRange.endDate, reportBillId]);

  const openCollectDue = async (bill) => {
    if (Number(bill.balance_due) <= 0) {
      toast.error("This bill has no remaining amount due.");
      return;
    }
    try {
      const { data } = await api.get("/funds/accounts");
      if (!Array.isArray(data)) throw new Error("The server returned an invalid fund account list.");
      const activeAccounts = data.filter((account) => account.is_active);
      if (activeAccounts.length === 0) {
        toast.error("Create or activate a fund account before collecting a bill payment.");
        return;
      }
      setPaymentForm({
        amount: Number(bill.balance_due).toFixed(2),
        account_id: String(activeAccounts[0].id),
        payment_date: new Date().toLocaleDateString("en-CA"),
        payment_method: PAYMENT_METHODS.includes(bill.payment_method) ? bill.payment_method : "Cash",
        reference_number: "",
        idempotency_key: crypto.randomUUID()
      });
      setCollectingBill(normalizeBillPayment(bill));
    } catch (error) {
      console.error("Failed to prepare billing payment collection:", error);
      toast.error(error.response?.data?.message || error.message || "Could not load active fund accounts.");
    }
  };

  const submitDuePayment = async (event) => {
    event.preventDefault();
    if (!collectingBill) return;
    const amount = Number(paymentForm.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > Number(collectingBill.balance_due)) {
      toast.error(`Enter an amount greater than zero and no more than ${currency(collectingBill.balance_due)}.`);
      return;
    }
    setPaymentSaving(true);
    try {
      const { data } = await api.post(`/billings/${collectingBill.id}/payments`, {
        payment_kind: "PAYMENT",
        account_id: Number(paymentForm.account_id),
        amount,
        payment_method: paymentForm.payment_method,
        payment_date: paymentForm.payment_date,
        reference_number: paymentForm.reference_number.trim(),
        idempotency_key: paymentForm.idempotency_key
      });
      const updatedBill = normalizeBillPayment(data);
      setBills((current) => current.map((bill) => String(bill.id) === String(updatedBill.id) ? updatedBill : bill));
      setViewingBill((current) => current && String(current.id) === String(updatedBill.id) ? updatedBill : current);
      setCollectingBill(null);
      toast.success(`Payment recorded. Remaining due: ${currency(updatedBill.balance_due)}.`);
    } catch (error) {
      console.error("Failed to collect billing due:", error);
      toast.error(error.response?.data?.message || error.message || "Could not record the payment.");
    } finally {
      setPaymentSaving(false);
    }
  };

  const loadCatalogProducts = useCallback(async () => {
    setCatalogLoading(true);
    try {
      let page = 1;
      let totalPages = 1;
      const productsFromCatalog = [];
      do {
        const response = await api.get("/products", {
          params: { page, limit: 100 }
        });
        if (!Array.isArray(response.data?.products)) {
          throw new Error("The server returned an invalid product catalog.");
        }
        productsFromCatalog.push(...response.data.products);
        totalPages = Math.max(1, Number(response.data.pagination?.totalPages) || 1);
        page += 1;
      } while (page <= totalPages);
      setCatalogProductDetails(productsFromCatalog);
      setCatalogProducts(productsFromCatalog.filter((product) => product.status === "Active"));
    } catch (error) {
      console.error("Failed to load billing product catalog:", error);
      toast.error(error.response?.data?.message || error.message || "Could not load catalog products.");
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => { loadBills(); }, [loadBills]);
  useEffect(() => { loadCatalogProducts(); }, [loadCatalogProducts]);
  useEffect(() => {
    let active = true;
    api.get("/customers")
      .then(({ data }) => {
        if (!Array.isArray(data)) throw new TypeError("The customers response must be an array.");
        if (active) setRegisteredCustomers(data);
      })
      .catch((error) => {
        console.error("Failed to fetch registered customers:", error);
        if (active) toast.error(error.response?.data?.message || "Could not load saved customers.");
      })
      .finally(() => {
        if (active) setRegisteredCustomersLoading(false);
      });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    let active = true;
    api.get("/categories")
      .then((response) => {
        if (!Array.isArray(response.data)) throw new Error("The server returned an invalid category list.");
        if (active) setCategories(response.data.filter((category) => category.status === "Active"));
      })
      .catch((error) => {
        console.error("Failed to load exchange item categories:", error);
        toast.error(error.response?.data?.message || error.message || "Could not load categories.");
      });
    return () => { active = false; };
  }, []);
  useEffect(() => {
      let active = true;
      api.get("/product-names", { params: { activeOnly: true } })
        .then((response) => {
          if (!Array.isArray(response.data)) throw new Error("The server returned an invalid product name list.");
          if (active) setBillingProductNames(response.data.filter((item) => item.status === "Active"));
        })
        .catch((error) => {
          console.error("Failed to load bilingual billing product names:", error);
          toast.error(error.response?.data?.message || error.message || "Could not load billing product names.");
        });
      return () => { active = false; };
  }, []);
  useEffect(() => {
    let active = true;
    api.get("/metals")
      .then((response) => {
        if (!Array.isArray(response.data)) throw new Error("The server returned an invalid metal list.");
        if (active) setMetals(response.data);
      })
      .catch((error) => {
        console.error("Failed to load billing metals:", error);
        toast.error(error.response?.data?.message || error.message || "Could not load metals.");
      });
    return () => { active = false; };
  }, []);

  const exportBills = () => {
    const billRows = [[
      "Bill ID", "Invoice No", "Created At", "Payment Type", "Payment Method", "Subtotal", "Discount Amount",
      "GST Amount", "Total Amount", "Paid Amount", "Balance Due", "Cash Refund Amount", "Customers JSON",
      "Products JSON", "Exchanges JSON"
    ]];
    const customerRows = [["Invoice No", "Name", "Phone", "Email", "Address"]];
    const productRows = [[
      "Invoice No", "Product ID", "Product Name (English)", "Product Name (Tamil)", "SKU", "Category", "Metal", "Purity", "Gross Weight",
      "Stone Weight", "Net Gold Weight", "Making Charge Type", "Making Charge", "Wastage Type", "Wastage", "Rate per Gram", "Gold Value",
      "MRP", "Offer Type", "Offer Price", "Discount Amount", "Tax Amount", "Final Price"
    ]];
    const exchangeRows = [[
      "Invoice No", "Product Name", "Category", "Metal Type", "Purity", "Weight",
      "Wastage Weight", "Net Weight", "Rate", "Rate Unit", "Credit Amount"
    ]];

    visibleBills.forEach((bill) => {
      const customersForBill = decodeArray(bill.customers);
      const productsForBill = decodeArray(bill.products);
      const exchangesForBill = decodeArray(bill.exchanges);
      billRows.push([
        bill.id,
        bill.invoice_no,
        bill.created_at ? String(bill.created_at) : "",
        bill.payment_type,
        bill.payment_method || "Not specified",
        Number(bill.sub_total) || 0,
        Number(bill.discount_amount) || 0,
        Number(bill.gst_amount) || 0,
        Number(bill.total_amount) || 0,
        Number(bill.paid_amount) || 0,
        Number(bill.balance_due) || 0,
        Number(bill.cash_refund_amount) || 0,
        JSON.stringify(customersForBill),
        JSON.stringify(productsForBill),
        JSON.stringify(exchangesForBill)
      ]);
      customersForBill.forEach((customer) => {
        customerRows.push([
          bill.invoice_no, customer.name || "", customer.phone || "",
          customer.email || "", customer.address || ""
        ]);
      });
      productsForBill.forEach((product) => {
        productRows.push([
          bill.invoice_no, product.product_id || "", product.product_name || "", product.product_name_ta || "", product.sku || product.product_code || "",
          product.category || "", product.metal_type || "", product.purity || "", product.gross_weight ?? "",
          product.stone_weight ?? "", product.net_gold_weight ?? "", product.making_charge_type || "", product.making_charge ?? "",
          product.wastage_type || "", product.wastage ?? "",
          product.rate_per_gram ?? "", product.gold_value ?? "", product.mrp ?? "",
          product.offer_type || "", product.offer_price ?? "", product.discount_amount ?? "",
          product.tax_amount ?? "", product.price ?? ""
        ]);
      });
      exchangesForBill.forEach((exchange) => {
        exchangeRows.push([
          bill.invoice_no, exchange.product_name || "", exchange.category || "",
          exchange.metal_type || "", exchange.purity || "", exchange.weight ?? "",
          exchange.wastage_weight ?? "", exchange.net_weight ?? "", exchange.rate_per_unit ?? "",
          exchange.rate_unit || "", exchange.credit_amount ?? ""
        ]);
      });
    });

    downloadXlsx([
      { name: "Bills", rows: billRows },
      { name: "Customers", rows: customerRows },
      { name: "Products", rows: productRows },
      { name: "Exchanges", rows: exchangeRows },
      { name: "Bill Import Template", rows: [BILL_IMPORT_HEADERS] }
    ], `billing-export-${todayKey}.xlsx`);
  };

  const importBillsFromExcel = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (catalogLoading) {
      toast.error("Wait for the product catalog to finish loading before importing.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error("The Excel file must be smaller than 10 MB.");
      return;
    }

    try {
      const rows = readXlsxRows(
        new Uint8Array(await file.arrayBuffer()),
        "Bill Import Template"
      );
      const entries = getBillImportEntries(rows, catalogProducts);
      const confirmed = window.confirm(
        `Import ${entries.length} new bill${entries.length === 1 ? "" : "s"}? Imported bills use current catalog prices, receive new invoice numbers, and start with zero paid. Existing bills are not changed.`
      );
      if (!confirmed) return;

      setImporting(true);
      const failures = [];
      let importedCount = 0;
      for (let index = 0; index < entries.length; index += 1) {
        try {
          await api.post("/billings", entries[index].payload);
          importedCount += 1;
        } catch (error) {
          console.error(`Failed to import billing row ${index + 2}:`, error);
          failures.push(`Row ${entries[index].rowNumber}: ${error.response?.data?.message || error.message || "Import failed."}`);
        }
      }
      if (importedCount > 0) {
        setCurrentPage(1);
        await loadBills();
      }
      if (failures.length) {
        toast.error(
          `Imported ${importedCount} of ${entries.length} bills. ${failures.slice(0, 3).join(" ")}${failures.length > 3 ? ` ${failures.length - 3} more row(s) failed.` : ""}`,
          { duration: 8000 }
        );
      } else {
        toast.success(`Imported ${importedCount} new bill${importedCount === 1 ? "" : "s"}.`);
      }
    } catch (error) {
      console.error("Failed to import billing Excel:", error);
      toast.error(error.message || "Could not import the Excel file.");
    } finally {
      setImporting(false);
    }
  };

  const subtotal = useMemo(
    () => roundCurrency(products.reduce((sum, product) => sum + (Number(product.price) || 0), 0)),
    [products]
  );
  const manualGrossWeight = Number(manualProduct.gross_weight) || 0;
  const manualStoneWeight = Number(manualProduct.stone_weight) || 0;
  const manualNetWeight = Math.round(Math.max(0, manualGrossWeight - manualStoneWeight) * 1000) / 1000;
  const manualRate = Number(manualProduct.rate_per_gram) || 0;
  const manualGoldValue = roundCurrency(manualNetWeight * manualRate);
  const manualMakingCharge = Number(manualProduct.making_charge) || 0;
  const manualWastage = Number(manualProduct.wastage) || 0;
  const manualMakingValue = roundCurrency(manualProduct.making_charge_type === "Percentage"
    ? manualGoldValue * manualMakingCharge / 100
    : manualMakingCharge);
  const manualWastageValue = roundCurrency(manualProduct.wastage_type === "Percentage"
    ? manualNetWeight * manualWastage / 100 * manualRate
    : manualWastage);
  const manualProductPrice = roundCurrency(manualGoldValue + manualMakingValue + manualWastageValue);
  const exchangeCredit = useMemo(
    () => paymentType === "EXCHANGE_GOLD"
      ? roundCurrency(exchanges.reduce((sum, exchange) => {
        const weight = Math.round((Number(exchange.weight) || 0) * 1000) / 1000;
        const wastageWeight = Math.round((Number(exchange.wastage_weight) || 0) * 1000) / 1000;
        const netWeight = Math.round(Math.max(0, weight - wastageWeight) * 1000) / 1000;
        const ratePerUnit = Number(exchange.rate_per_unit) || 0;
        const credit = netWeight * ratePerUnit;
        return sum + (Number.isFinite(credit) ? roundCurrency(credit) : 0);
      }, 0))
      : 0,
    [exchanges, paymentType]
  );
  const discountAmount = discountInput.trim() === "" ? 0 : roundCurrency(Number(discountInput));
  const validDiscount = Number.isFinite(discountAmount)
    && discountAmount >= 0
    && discountAmount <= subtotal
    && (!takeOrderBilling || discountAmount + exchangeCredit <= subtotal);
  const gstRate = gstRateInput.trim() === "" ? 0 : Number(gstRateInput);
  const validGst = Number.isFinite(gstRate) && gstRate >= 0 && gstRate <= 100;
  const taxableAmount = Math.max(0, roundCurrency(subtotal - discountAmount));
  const gst = validGst && validDiscount
    ? roundCurrency(taxableAmount * (taxMode === "inclusive" ? gstRate / (100 + gstRate) : gstRate / 100))
    : 0;
  const totalBeforeExchange = roundCurrency(taxableAmount + (taxMode === "inclusive" ? 0 : gst));
  const cashRefundAmount = !takeOrderBilling && paymentType === "EXCHANGE_GOLD"
    ? roundCurrency(Math.max(0, exchangeCredit - totalBeforeExchange))
    : 0;
  const total = roundCurrency(Math.max(0, totalBeforeExchange - exchangeCredit));
  const cashCollected = cashCollectedInput.trim() === "" ? 0 : roundCurrency(Number(cashCollectedInput));
  const validCashCollected = cashRefundAmount > 0 || (
    Number.isFinite(cashCollected)
    && cashCollected >= 0
    && cashCollected <= total
  );
  const balanceDue = roundCurrency(Math.max(0, total - cashCollected));
  useEffect(() => {
    if (!editingBillId && !takeOrderBilling && !cashCollectedManuallyEdited) {
      setCashCollectedInput(String(total));
    }
  }, [editingBillId, takeOrderBilling, cashCollectedManuallyEdited, total]);
  const takeOrderTaxableSubtotal = Math.max(0, subtotal - discountAmount);
  const takeOrderExchangeSubtotal = Math.max(0, takeOrderTaxableSubtotal - exchangeCredit);
  const takeOrderGstRate = Number(gstRate) || 0;
  const billSummaryGst = takeOrderBilling
    ? paymentType === "EXCHANGE_GOLD"
      ? roundCurrency(takeOrderExchangeSubtotal * takeOrderGstRate / 100)
      : roundCurrency(Number(takeOrderBilling.gst_amount) || 0)
    : gst;
  const billSummaryTotal = takeOrderBilling
    ? paymentType === "EXCHANGE_GOLD"
      ? roundCurrency(takeOrderExchangeSubtotal + billSummaryGst)
      : roundCurrency(Number(takeOrderBilling.total_amount) || 0)
    : total;
  const billSummaryPaid = takeOrderBilling
    ? roundCurrency(Number(takeOrderBilling.advance_amount) || 0)
    : 0;
  const billSummaryBalance = takeOrderBilling
    ? roundCurrency(Math.max(0, billSummaryTotal - billSummaryPaid))
    : 0;
  const exchangeExceedsTakeOrderBalance = Boolean(
    takeOrderBilling
    && paymentType === "EXCHANGE_GOLD"
    && billSummaryTotal < billSummaryPaid
  );
  const totalBilled = roundCurrency(bills.reduce((sum, bill) => sum + (Number(bill.total_amount) || 0), 0));
  const todayBilled = roundCurrency(bills.reduce((sum, bill) => {
    if (!bill.created_at || new Date(bill.created_at).toLocaleDateString("en-CA") !== todayKey) return sum;
    return sum + (Number(bill.total_amount) || 0);
  }, 0));
  const totalExchangeAmount = bills.reduce((sum, bill) => {
    if (bill.payment_type !== "EXCHANGE_GOLD") return sum;
    return sum + decodeArray(bill.exchanges).reduce((exchangeSum, exchange) => (
      exchangeSum + (Number(exchange.credit_amount) || 0)
    ), 0);
  }, 0);
  const dueAmount = roundCurrency(bills.reduce((sum, bill) => (
    sum + Math.max(0, Number(bill.balance_due) || 0)
  ), 0));
  const visibleBills = useMemo(() => {
    const query = billSearch.trim().toLowerCase();
    return bills.filter((bill) => {
      if (paymentFilter !== "ALL" && bill.payment_type !== paymentFilter) return false;
      if (!query) return true;
      const searchableValues = [
        bill.invoice_no,
        bill.tack_order_no,
        ...decodeArray(bill.customers).flatMap((customer) => [customer.name, customer.phone, customer.email]),
        ...decodeArray(bill.products).flatMap((product) => [product.product_name, product.sku, product.category]),
        ...decodeArray(bill.exchanges).flatMap((exchange) => [exchange.product_name, exchange.category, exchange.metal_type, exchange.purity])
      ];
      return searchableValues.some((value) => String(value || "").toLowerCase().includes(query));
    });
  }, [bills, billSearch, paymentFilter]);
  const totalPages = Math.ceil(visibleBills.length / billsPerPage);
  const activePage = Math.min(currentPage, Math.max(totalPages, 1));
  const paginatedBills = useMemo(
    () => visibleBills.slice((activePage - 1) * billsPerPage, activePage * billsPerPage),
    [visibleBills, activePage, billsPerPage]
  );

  const printBill = async (bill) => {
    const printWindow = window.open("", "_blank", "width=900,height=700");
    if (!printWindow) {
      toast.error("Allow pop-ups to print this bill.");
      return;
    }

    const billCustomers = decodeArray(bill.customers);
    const billProducts = decodeArray(bill.products).map(getProductWithCatalogDetails);
    const billExchanges = decodeArray(bill.exchanges);
    const lineItems = [
      ...billProducts.map((product) => ({
        name: product.product_name,
        nameTamil: product.product_name_ta || "",
        category: product.category,
        metalType: product.metal_type,
        purity: product.purity,
        quantity: product.quantity ?? 1,
        makingCharge: formatMakingCharge(product),
        stoneWeight: product.stone_weight,
        weight: product.gross_weight,
        wastageWeight: formatWastage(product),
        netWeight: product.net_gold_weight,
        rate: product.rate_per_gram,
        rateUnit: product.rate_unit || "gram",
        amount: Number(product.price) || 0,
        isExchange: false
      })),
      ...billExchanges.map((exchange) => ({
        name: exchange.product_name || "Exchange item",
        category: exchange.category,
        metalType: exchange.metal_type,
        purity: exchange.purity,
        quantity: 1,
        makingCharge: "—",
        weight: exchange.weight,
        wastageWeight: exchange.wastage_weight,
        netWeight: exchange.net_weight,
        rate: exchange.rate_per_unit,
        rateUnit: exchange.rate_unit || "gram",
        amount: -(Number(exchange.credit_amount) || 0),
        isExchange: true
      }))
    ];
    const rows = lineItems.map((item, index) => {
      const weightUnit = item.rateUnit === "carat" ? "carat" : "g";
      const details = [
        [item.category, item.metalType, item.purity].filter(Boolean).join(" · "),
        item.weight == null || item.weight === "" ? "" : `Gross ${formatWeight(item.weight, weightUnit)}`,
        item.stoneWeight == null || item.stoneWeight === "" ? "" : `Stone ${formatWeight(item.stoneWeight, "g")}`,
        item.netWeight == null || item.netWeight === "" ? "" : `Net ${formatWeight(item.netWeight, weightUnit)}`,
        item.makingCharge === "—" ? "" : `Making ${item.makingCharge}`,
        item.wastageWeight == null || item.wastageWeight === "" || item.wastageWeight === "—"
          ? ""
          : `Wastage ${item.isExchange ? formatWeight(item.wastageWeight, weightUnit) : item.wastageWeight}`
      ].filter(Boolean).join(" · ");
      return `
        <tr>
          <td class="serial">${index + 1}</td>
          <td class="description">
            <strong>${escapeHtml(item.name || "—")}</strong>
            ${item.nameTamil ? `<br><small lang="ta">${escapeHtml(item.nameTamil)}</small>` : ""}
            ${details ? `<br><small>${escapeHtml(details)}</small>` : ""}
          </td>
          <td class="rate">${item.rate == null || item.rate === "" ? "—" : `${currency(item.rate)} / ${escapeHtml(item.rateUnit)}`}</td>
          <td class="quantity">${escapeHtml(item.quantity)}</td>
          <td class="amount ${item.isExchange ? "exchange" : ""}">${item.isExchange ? "−" : ""}${currency(Math.abs(item.amount))}</td>
        </tr>
      `;
    }).join("");
    const exchangeTotal = billExchanges.reduce((sum, item) => sum + (Number(item.credit_amount) || 0), 0);
    const date = bill.created_at ? new Date(bill.created_at).toLocaleDateString("en-IN") : "—";
    let receiptSettings;
    try {
      receiptSettings = await getReceiptSettings();
    } catch (error) {
      printWindow.close();
      console.error("Failed to load receipt settings for printing:", error);
      toast.error(error.response?.data?.message || "Could not load receipt settings.");
      return;
    }
    let logoUrl = "";
    if (receiptSettings.logoUrl) {
      try {
        if (/^data:image\/(?:png|jpeg|webp);base64,/i.test(receiptSettings.logoUrl)) {
          logoUrl = receiptSettings.logoUrl;
        } else {
          const parsedLogoUrl = new URL(receiptSettings.logoUrl, window.location.origin);
          if (!["http:", "https:"].includes(parsedLogoUrl.protocol)) {
            throw new Error("Logo URL must use HTTP or HTTPS.");
          }
          logoUrl = parsedLogoUrl.href;
        }
      } catch (error) {
        toast.error("Receipt logo URL is invalid.");
        console.error("Invalid receipt logo URL:", error);
        printWindow.close();
        return;
      }
    }
    const shopName = escapeHtml(receiptSettings.shopName);
    const shopAddress = escapeHtml(receiptSettings.address);
    const shopGstNumber = escapeHtml(receiptSettings.gstNumber);
    const shopPhone = escapeHtml(receiptSettings.phone);
    const footerMessage = escapeHtml(receiptSettings.footerMessage);
    const customerNames = billCustomers.map((customer) => customer.name).filter(Boolean).join(", ");
    const customerPhones = billCustomers.map((customer) => customer.phone).filter(Boolean).join(", ");
    const customerAddresses = billCustomers.map((customer) => customer.address).filter(Boolean).join(", ");
    const customerEmails = billCustomers.map((customer) => customer.email).filter(Boolean).join(", ");
    const paymentMethod = escapeHtml(bill.payment_method || "—");
    const balanceDue = Math.max(0, Number(bill.balance_due) || 0);
    const paidInFull = balanceDue === 0;
    const statusStamp = paidInFull
      ? `<div class="stamp paid"><strong>PAID</strong><small>PAID IN FULL</small></div>`
      : `<div class="stamp due"><strong>BALANCE DUE</strong><small>Due ${currency(balanceDue)}</small></div>`;

    try {
      printWindow.document.open();
      printWindow.document.write(`<!doctype html>
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <title>Bill ${escapeHtml(bill.invoice_no)}</title>
          <style>
            * { box-sizing: border-box; }
            body { margin: 0; padding: 0; color: #13314c; font: 9px Arial, sans-serif; }
            .invoice { position: relative; width: calc(100% - 16mm); max-width: 170mm; min-height: 125mm; margin: 8mm auto; padding: 6mm; overflow: hidden; border: 1px solid #3985bd; }
            .watermark { position: absolute; z-index: 0; top: 50%; left: 50%; width: 80mm; max-height: 80mm; object-fit: contain; opacity: .055; transform: translate(-50%, -50%); pointer-events: none; }
            .content { position: relative; z-index: 1; }
            .brand { display: flex; align-items: center; gap: 3mm; min-height: 18mm; padding-bottom: 3mm; border-bottom: 1px solid #c8d8e6; }
            .logo { flex: 0 0 auto; width: 22mm; height: 17mm; object-fit: contain; }
            .shop-info { min-width: 0; flex: 1; }
            .shop-name { margin: 0 0 1mm; color: #123d60; font-size: 14px; font-weight: 800; }
            .address { margin: 0; color: #526b80; font-size: 8px; line-height: 1.35; }
            .contact { flex: 0 0 auto; text-align: right; line-height: 1.7; }
            .invoice-number { color: #b63b00; font-size: 9px; font-weight: 800; }
            .invoice-title { width: max-content; margin: 2mm auto 3mm; padding: 1mm 4mm; border: 1px solid #12639a; border-radius: 2px; color: #123d60; font-size: 9px; font-weight: 800; letter-spacing: 1px; }
            .payment-meta { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; padding: 1mm 0 2mm; border-bottom: 1px dashed #9bb5ca; }
            .payment-meta div { display: flex; justify-content: space-between; gap: 2mm; }
            .payment-meta span { color: #536c82; }
            .payment-meta strong { color: #123d60; }
            .section-title { margin: 3mm 0 1mm; color: #123d60; font-size: 8px; font-weight: 800; letter-spacing: 1px; }
            .party-row { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; min-height: 6mm; padding: 1.2mm 0; border-bottom: 1px dashed #a9bfd1; }
            .party-field { display: flex; gap: 2mm; min-width: 0; }
            .party-field span { flex: 0 0 auto; color: #536c82; }
            .party-field strong { min-width: 0; overflow-wrap: anywhere; color: #153b5c; }
            table { width: 100%; margin-top: 3mm; border-collapse: collapse; }
            th, td { padding: 1.8mm 1.4mm; border: 1px solid #c0d0df; text-align: left; vertical-align: top; }
            th { background: #123d60; color: white; font-size: 7px; letter-spacing: .2px; text-transform: uppercase; }
            td { color: #1f3a52; }
            .serial, .quantity { width: 8mm; text-align: center; }
            .description { width: 48%; }
            .description strong { font-size: 8px; }
            .description small { color: #536c82; font-size: 7px; line-height: 1.45; }
            .description [lang="ta"] { font-family: "Nirmala UI", "Latha", "Noto Sans Tamil", "Arial Unicode MS", sans-serif; }
            .rate, .amount { text-align: right; white-space: nowrap; }
            .exchange { color: #c62828; font-weight: 700; }
            .summary { display: grid; grid-template-columns: 30mm minmax(0, 1fr); gap: 4mm; align-items: center; margin-top: 3mm; }
            .stamp { display: flex; min-height: 17mm; flex-direction: column; align-items: center; justify-content: center; gap: 1mm; border: 1.4px solid currentColor; border-radius: 3px; text-align: center; transform: rotate(-8deg); }
            .stamp strong { font-size: 10px; letter-spacing: 1px; }
            .stamp small { font-size: 7px; font-weight: 700; }
            .stamp.paid { color: #125b88; }
            .stamp.due { color: #b64b0c; }
            .totals { min-width: 0; }
            .total-row { display: flex; justify-content: space-between; gap: 4mm; padding: 1mm 0; }
            .grand-total { margin-top: 1mm; padding: 2mm 0; border-top: 1.5px solid #1b6fa4; border-bottom: 1px solid #c4d4e1; color: #123d60; font-size: 12px; font-weight: 800; }
            .due-total { font-weight: 800; }
            footer { margin-top: 4mm; padding-top: 3mm; border-top: 1px solid #c8d8e6; color: #123d60; text-align: center; font-size: 8px; font-weight: 700; }
            @page { size: A4; margin: 0; }
            @media print { .invoice { margin: 8mm auto; } }
            @media screen and (max-width: 520px) { .invoice { width: calc(100% - 16px); margin: 8px auto; padding: 12px; } .logo { width: 18mm; } .shop-name { font-size: 12px; } .contact { max-width: 30%; overflow-wrap: anywhere; } }
          </style>
        </head>
        <body>
          <main class="invoice">
            ${logoUrl ? `<img class="watermark" src="${escapeHtml(logoUrl)}" alt="" />` : ""}
            <div class="content">
              <header class="brand">
                ${logoUrl ? `<img id="shop-logo" class="logo" src="${escapeHtml(logoUrl)}" alt="${shopName} logo" />` : ""}
                <div class="shop-info">
                  <h1 class="shop-name">${shopName}</h1>
                  ${shopAddress ? `<p class="address">${shopAddress}</p>` : ""}
                  ${shopGstNumber ? `<p class="address"><strong>GSTIN:</strong> ${shopGstNumber}</p>` : ""}
                </div>
                <div class="contact">
                  ${shopPhone ? `<div><strong>Cell:</strong> ${shopPhone}</div>` : ""}
                  <div class="invoice-number">Bill No. ${escapeHtml(bill.invoice_no || "—")}</div>
                </div>
              </header>
              <div class="invoice-title">INVOICE</div>
              <div class="payment-meta">
                <div><span>Payment</span><strong>${bill.payment_type === "EXCHANGE_GOLD" ? "Exchange Gold" : "Full Payment"}</strong></div>
                <div><span>Payment Method</span><strong>${paymentMethod}</strong></div>
              </div>
              <h2 class="section-title">PARTY DETAILS</h2>
              <div class="party-row">
                <div class="party-field"><span>Date:</span><strong>${escapeHtml(date)}</strong></div>
                ${customerPhones ? `<div class="party-field"><span>Cell:</span><strong>${escapeHtml(customerPhones)}</strong></div>` : "<div></div>"}
              </div>
              <div class="party-row">
                <div class="party-field"><span>Party Name:</span><strong>${escapeHtml(customerNames || "—")}</strong></div>
                ${bill.tack_order_no ? `<div class="party-field"><span>Take Order No:</span><strong>${escapeHtml(bill.tack_order_no)}</strong></div>` : ""}
              </div>
              ${customerAddresses ? `<div class="party-row"><div class="party-field"><span>Party Address:</span><strong>${escapeHtml(customerAddresses)}</strong></div></div>` : ""}
              ${customerEmails ? `<div class="party-row"><div class="party-field"><span>Party Mail ID:</span><strong>${escapeHtml(customerEmails)}</strong></div></div>` : ""}
              <table>
                <thead><tr><th class="serial">S.No.</th><th class="description">Description of Goods</th><th class="rate">Rate</th><th class="quantity">Qty</th><th class="amount">Amount</th></tr></thead>
                <tbody>${rows || '<tr><td colspan="5">No items</td></tr>'}</tbody>
              </table>
              <div class="summary">
                ${statusStamp}
                <div class="totals">
                  <div class="total-row"><span>Sub-Total</span><span>${currency(bill.sub_total)}</span></div>
                  ${Number(bill.discount_amount) > 0 ? `<div class="total-row"><span>Discount</span><span>−${currency(bill.discount_amount)}</span></div>` : ""}
                  ${exchangeTotal > 0 ? `<div class="total-row"><span>Exchange Amount</span><span>−${currency(exchangeTotal)}</span></div>` : ""}
                  <div class="total-row"><span>GST</span><span>${currency(bill.gst_amount)}</span></div>
                  <div class="total-row grand-total"><span>Total</span><span>${currency(bill.total_amount)}</span></div>
                  ${Number(bill.cash_refund_amount) > 0 ? `<div class="total-row"><strong>Cash payout to customer</strong><strong>${currency(bill.cash_refund_amount)}</strong></div>` : ""}
                  <div class="total-row"><span>Paid</span><span>${currency(bill.paid_amount)}</span></div>
                  <div class="total-row due-total"><span>Balance Due</span><span>${currency(balanceDue)}</span></div>
                </div>
              </div>
              <footer>${footerMessage || ""}</footer>
            </div>
          </main>
        </body>
      </html>`);
      printWindow.document.close();
      printWindow.focus();
      let printStarted = false;
      const startPrint = () => {
        if (printStarted || printWindow.closed) return;
        printStarted = true;
        printWindow.focus();
        printWindow.print();
      };
      const pendingImages = Array.from(printWindow.document.images || []).filter((img) => !img.complete);
      if (!pendingImages.length) startPrint();
      else {
        let remaining = pendingImages.length;
        const onImageDone = () => {
          remaining -= 1;
          if (remaining <= 0) startPrint();
        };
        pendingImages.forEach((img) => {
          img.addEventListener("load", onImageDone, { once: true });
          img.addEventListener("error", onImageDone, { once: true });
        });
        printWindow.setTimeout(startPrint, 1500);
      }
    } catch (error) {
      printWindow.close();
      console.error("Failed to open bill print dialog:", error);
      toast.error("Could not open the print dialog. Please try again.");
    }
  };

  const resetForm = () => {
    setMobileBillStep("products");
    setTakeOrderBilling(null);
    setEditingBillId(null);
    setCustomers([{ ...EMPTY_CUSTOMER }]);
    setProducts([]);
    setProductToAdd({ ...EMPTY_PRODUCT });
    setProductEntryMode("catalog");
    setManualProduct(createManualProductDraft(currentGoldRates?.rates || []));
    setGstRateInput("0");
    setTaxMode("exclusive");
    setDiscountInput("");
    setCashCollectedInput("");
    setCashCollectedManuallyEdited(false);
    setExchanges([]);
    setPaymentType("FULL_PAYMENT");
    setPaymentMethod("Cash");
  };

  const editBill = (bill) => {
    if (location.pathname === "/admin/billings") {
      navigate(`/admin/billings/${bill.id}/edit`, { state: { billToEdit: bill } });
    }
    const billCustomers = decodeArray(bill.customers);
    const billProducts = decodeArray(bill.products);
    const billExchanges = decodeArray(bill.exchanges);
    const billSubtotal = Number(bill.sub_total) || 0;
    const billDiscount = Number(bill.discount_amount) || 0;
    const exchangeTotal = billExchanges.reduce((sum, exchange) => sum + (Number(exchange.credit_amount) || 0), 0);
    const taxableSubtotal = Math.max(0, billSubtotal - billDiscount - exchangeTotal);
    const savedTaxMode = bill.tax_mode === "inclusive" ? "inclusive" : "exclusive";
    const savedGstRate = taxableSubtotal > 0
      ? Math.round((Number(bill.gst_amount || 0) / (savedTaxMode === "inclusive" ? taxableSubtotal - Number(bill.gst_amount || 0) : taxableSubtotal)) * 10000) / 100
      : 0;

    setMobileBillStep("products");
    setEditingBillId(bill.id);
    setCustomers(billCustomers.length ? billCustomers : [{ ...EMPTY_CUSTOMER }]);
    setProducts(billProducts.map((product) => ({
      ...product,
      product_id: String(product.product_id || "")
    })));
    setProductToAdd({ ...EMPTY_PRODUCT });
    setExchanges(billExchanges.map((exchange) => ({
      ...EMPTY_EXCHANGE,
      ...exchange,
      category_is_other: !categories.some((category) => category.name === exchange.category),
      weight: String(exchange.weight ?? ""),
      wastage_weight: String(exchange.wastage_weight ?? ""),
      rate_per_unit: String(exchange.rate_per_unit ?? "")
    })));
    setPaymentType(bill.payment_type);
    setPaymentMethod(PAYMENT_METHODS.includes(bill.payment_method) ? bill.payment_method : "Cash");
    setGstRateInput(String(savedGstRate));
    setTaxMode(savedTaxMode);
    setDiscountInput(billDiscount ? String(billDiscount) : "");
    setCashCollectedInput(String(Number(bill.paid_amount) || 0));
    setCashCollectedManuallyEdited(true);
    setShowForm(true);
  };

  const deleteBill = async (bill) => {
    if (!window.confirm(`Delete bill ${bill.invoice_no}? This cannot be undone.`)) return;
    try {
      await api.delete(`/billings/${bill.id}`);
      toast.success("Bill deleted.");
      await loadBills();
    } catch (error) {
      console.error("Failed to delete bill:", error);
      toast.error(error.response?.data?.message || "Could not delete bill.");
    }
  };

  const updateRow = (setter, index, field, value) => {
    setter((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, [field]: value } : row));
  };

  const selectRegisteredCustomer = (index, customerId) => {
    if (!customerId) {
      updateRow(setCustomers, index, "customer_id", "");
      return;
    }
    const selected = registeredCustomers.find((item) => String(item.id) === customerId);
    if (!selected) {
      toast.error("That saved customer could not be found.");
      return;
    }
    setCustomers((rows) => rows.map((row, rowIndex) => rowIndex === index ? {
      customer_id: String(selected.id),
      name: selected.full_name || "",
      phone: selected.mobile || "",
      email: selected.email || "",
      address: [
        selected.address,
        [selected.city, selected.district, selected.state, selected.pincode].filter(Boolean).join(", ")
      ].filter(Boolean).join(", ")
    } : row));
  };

  const updateCustomerField = (index, field, value) => {
    setCustomers((rows) => rows.map((row, rowIndex) => rowIndex === index
      ? { ...row, [field]: value, customer_id: "" }
      : row));
  };

  const getCatalogProductForBill = (productId) => {
    const selected = catalogProducts.find((item) => String(item.id) === productId);
    if (!selected) return null;
    const price = Number(selected.final_selling_price) > 0
      ? Number(selected.final_selling_price)
      : Number(selected.offer_price) > 0
        ? Number(selected.offer_price)
        : Number(selected.mrp || 0);
    const resolved = resolveProductDetails({
      ...selected,
      product_id: String(selected.id),
      product_name: selected.name,
      category: selected.category,
      purity: selected.purity || "",
      metal_type: selected.metal_type || "Gold",
      rate_per_gram: selected.gold_rate_per_gram ?? null,
      price
    }, metalRates, currentGoldRates, true);
    const hasNetWeight = Number(resolved.net_gold_weight) > 0;
    const activeRate = findItemRate(metalRates, resolved.metal_type, resolved.purity);
    const currentRate = Number(activeRate?.rate_per_unit ?? activeRate?.rate_per_gram);
    const hasCurrentRate = Number.isFinite(currentRate) && currentRate > 0;
    const currentPrice = hasNetWeight && hasCurrentRate
      ? calculatePriceForNetWeight({
        ...resolved,
        gold_rate_per_gram: currentRate
      }, Number(resolved.net_gold_weight)).price
      : null;
    return {
      ...resolved,
      price: hasNetWeight ? currentPrice : price,
      current_rate_error: hasNetWeight && !hasCurrentRate
        ? `No active rate matches ${resolved.metal_type} ${resolved.purity}.`
        : ""
    };
  };

  const getCurrentCatalogPrice = (product) => (
    getCatalogProductForBill(String(product.id))?.price ?? null
  );

  const selectCatalogProduct = (productId) => {
    setProductToAdd(getCatalogProductForBill(productId) || { ...EMPTY_PRODUCT });
  };

  const addCatalogProduct = (productId) => {
    const selectedProduct = getCatalogProductForBill(productId);
    if (!selectedProduct) {
      toast.error("Selected catalog product is no longer available.");
      return;
    }
    if (selectedProduct.current_rate_error || selectedProduct.price == null) {
      toast.error(selectedProduct.current_rate_error || "This product has no valid current price.");
      return;
    }
    setProducts((rows) => [...rows, selectedProduct]);
    setProductToAdd({ ...EMPTY_PRODUCT });
    toast.success(`${selectedProduct.product_name || "Product"} added to bill.`);
  };

  const addManualProduct = () => {
    const selectedProductName = billingProductNames.find(
      (item) => String(item.id) === String(manualProduct.product_name_id)
    );
    if (!selectedProductName || !manualProduct.metal_type || !manualProduct.purity) {
      toast.error("Select a saved product name, metal, and purity.");
      return;
    }
    if (manualGrossWeight <= 0 || manualStoneWeight > manualGrossWeight || manualNetWeight <= 0) {
      toast.error("Enter valid gross, stone, and net weights.");
      return;
    }
    if (!manualRate || !Number.isFinite(manualRate) || manualRate <= 0) {
      toast.error("Enter a valid rate per gram.");
      return;
    }
    const makingCharge = Number(manualProduct.making_charge);
    const wastage = Number(manualProduct.wastage);
    const validManualCharge = (value, type) => (
      Number.isFinite(value)
      && value >= 0
      && (type !== "Percentage" || value <= 100)
    );
    if (!validManualCharge(makingCharge, manualProduct.making_charge_type)
      || !validManualCharge(wastage, manualProduct.wastage_type)) {
      toast.error("Percentage values must be between 0 and 100; fixed amounts must be non-negative.");
      return;
    }
    const item = {
      manual_entry: true,
      product_id: "",
      product_name_id: selectedProductName.id,
      product_name: selectedProductName.name_en,
      product_name_ta: selectedProductName.name_ta,
      category: manualProduct.category,
      metal_type: manualProduct.metal_type,
      purity: manualProduct.purity,
      gross_weight: manualGrossWeight,
      stone_weight: manualStoneWeight,
      net_gold_weight: manualNetWeight,
      making_charge_type: manualProduct.making_charge_type,
      making_charge: makingCharge,
      wastage_type: manualProduct.wastage_type,
      wastage,
      rate_per_gram: manualRate,
      rate_unit: "gram",
      gold_value: manualGoldValue,
      price: manualProductPrice
    };
    setProducts((rows) => [...rows, item]);
    setManualProduct((current) => ({
      ...EMPTY_MANUAL_PRODUCT,
      metal_type: current.metal_type,
      purity: current.purity,
      rate_per_gram: current.rate_per_gram
    }));
    toast.success(`${item.product_name} added to bill.`);
  };

  const saveBill = async (event) => {
    event.preventDefault();
    if (products.length === 0) {
      toast.error("Add at least one product.");
      return;
    }
    if (products.some((product) => !product.manual_entry && !product.product_id)) {
      toast.error("Select a catalog product for each catalog product row.");
      return;
    }
    if (paymentType === "EXCHANGE_GOLD" && exchanges.length === 0) {
      toast.error("Add at least one exchange item.");
      return;
    }
    if (paymentType === "EXCHANGE_GOLD" && exchanges.some((exchange) => (
      !Number.isFinite(Number(exchange.weight))
      || Number(exchange.weight) <= 0
      || !Number.isFinite(Number(exchange.wastage_weight || 0))
      || Number(exchange.wastage_weight || 0) < 0
      || Number(exchange.wastage_weight || 0) > Number(exchange.weight)
    ))) {
      toast.error("Enter a valid weight and wastage weight for each exchange item.");
      return;
    }
    if (paymentType === "EXCHANGE_GOLD" && exchanges.some((exchange) => {
      const currentRate = findItemRate(metalRates, exchange.metal_type, exchange.purity);
      const rate = exchange.rate_per_unit === "" || exchange.rate_per_unit == null
        ? Number(currentRate?.rate_per_unit ?? currentRate?.rate_per_gram)
        : Number(exchange.rate_per_unit);
      return !Number.isFinite(rate) || rate <= 0;
    })) {
      toast.error("Enter a valid rate for each exchange item.");
      return;
    }
    if (takeOrderBilling && exchangeCredit > subtotal) {
      toast.error("Exchange amount cannot exceed the purchased products subtotal for a take order.");
      return;
    }
    if (exchangeExceedsTakeOrderBalance) {
      toast.error("Exchange credit cannot exceed the take order's remaining balance.");
      return;
    }
    if (!validDiscount) {
      toast.error(takeOrderBilling
        ? "Discount and exchange credit cannot exceed the purchased products subtotal."
        : "Discount cannot exceed the purchased products subtotal.");
      return;
    }
    if (!validGst) {
      toast.error("Enter a valid GST percentage between 0 and 100.");
      return;
    }
    if (!validCashCollected) {
      toast.error("Cash collected cannot exceed the total bill.");
      return;
    }
    setSaving(true);
    try {
      const billingPayload = {
        customers: customers.map(({ name, phone, email, address }) => ({ name, phone, email, address })),
        products: products.map((product) => product.manual_entry ? {
          manual_entry: true,
          product_name_id: product.product_name_id == null ? null : Number(product.product_name_id),
          product_name: product.product_name,
          product_name_ta: product.product_name_ta || "",
          category: product.category,
          metal_type: product.metal_type,
          purity: product.purity,
          gross_weight: Number(product.gross_weight),
          stone_weight: Number(product.stone_weight || 0),
          net_gold_weight: Number(product.net_gold_weight),
          making_charge_type: product.making_charge_type || "Percentage",
          making_charge: Number(product.making_charge),
          wastage_type: product.wastage_type || "Percentage",
          wastage: Number(product.wastage),
          rate_per_gram: Number(product.rate_per_gram)
        } : { product_id: Number(product.product_id) }),
        exchanges: paymentType === "EXCHANGE_GOLD"
          ? exchanges.map((exchange) => ({
            product_name: `${exchange.metal_type || "Gold"} ${exchange.purity || ""} exchange item`.trim(),
            category: exchange.category,
            metal_type: exchange.metal_type,
            purity: exchange.purity,
            weight: Number(exchange.weight),
            wastage_weight: Number(exchange.wastage_weight || 0),
            rate_per_unit: Number(exchange.rate_per_unit === "" || exchange.rate_per_unit == null
              ? findItemRate(metalRates, exchange.metal_type, exchange.purity)?.rate_per_unit
                ?? findItemRate(metalRates, exchange.metal_type, exchange.purity)?.rate_per_gram
              : exchange.rate_per_unit)
          }))
          : [],
        payment_type: paymentType,
        payment_method: paymentMethod,
        gst_rate: gstRate,
        tax_mode: taxMode,
        discount_amount: discountAmount,
        paid_amount: cashRefundAmount > 0
          ? 0
          : editingBillId || cashCollectedManuallyEdited
          ? (validCashCollected ? cashCollected : 0)
          : undefined
      };
      if (editingBillId) {
        await api.put(`/billings/${editingBillId}`, billingPayload);
        toast.success("Bill updated.");
      } else if (takeOrderBilling) {
        const { data } = await api.post(`/tack-orders/${takeOrderBilling.id}/bill`, billingPayload);
        if (!data?.bill?.id) throw new TypeError("The server returned an invalid bill.");
        setViewingBill(normalizeBillPayment(data.bill));
        toast.success(data.created
          ? `Bill ${data.bill.invoice_no} created.`
          : `Bill ${data.bill.invoice_no} already exists.`);
      } else {
        await api.post("/billings", billingPayload);
        toast.success("Bill saved.");
      }
      resetForm();
      setShowForm(false);
      setCurrentPage(1);
      await loadBills();
      if (location.pathname.startsWith("/admin/billings/")) {
        navigate("/admin/billings", { replace: true });
      }
    } catch (error) {
      console.error("Failed to save bill:", error);
      toast.error(error.response?.data?.message || "Could not save bill.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="min-h-screen space-y-5 bg-[#F4F7F6] p-2 text-slate-800 sm:p-4">
      {!showForm ? (
        <>
          <header className="relative isolate overflow-hidden rounded-3xl bg-gradient-to-br from-[#064A41] via-[#056458] to-[#087568] px-5 py-7 text-white shadow-lg shadow-emerald-950/10 sm:px-8 sm:py-8">
            <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-24 -z-10 h-64 w-64 rounded-full border-[30px] border-white/5" />
            <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 -z-10 w-1/2 bg-gradient-to-l from-white/[0.06] to-transparent" />
            <div className="relative flex flex-col items-start justify-between gap-5 sm:flex-row sm:items-end">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-200">Billing Management</p>
                <h1 className="mt-1 text-2xl font-extrabold tracking-tight sm:text-3xl">Billing Overview</h1>
                <p className="mt-2 max-w-2xl text-sm leading-relaxed text-white/75">Manage customer bills, payment methods, and collected totals.</p>
              </div>
              <button type="button" onClick={() => navigate("/admin/billings/new")} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-white/20 focus:outline-none focus:ring-4 focus:ring-white/20">
                <FiPlus size={18} /> New Bill
              </button>
            </div>
          </header>
          <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Billing totals">
            {[
              { label: "Total Amount", value: totalBilled, trend: `${bills.length} bill${bills.length === 1 ? "" : "s"} recorded`, icon: <FiDollarSign />, color: "green" },
              { label: "Today's Amount", value: todayBilled, trend: "Today's billing total", icon: <FiCalendar />, color: "blue" },
              { label: "Exchange Amount", value: totalExchangeAmount, trend: "Exchange items total", icon: <FiRepeat />, color: "amber" },
              { label: "Due Amount", value: dueAmount, trend: "Outstanding bill balances", icon: <FiDollarSign />, color: "red" }
            ].map((card) => (
              <article
                key={card.label}
                className={`relative flex h-[160px] min-w-0 items-center gap-3 overflow-hidden rounded-xl border-y border-r border-l-4 p-3 shadow-[0_3px_12px_rgba(30,41,59,0.1)] transition-all hover:-translate-y-0.5 hover:shadow-md ${
                  card.color === "green" ? "border-l-emerald-500 border-y-emerald-900/20 border-r-emerald-900/20 bg-[#123f35]" :
                  card.color === "blue" ? "border-l-sky-500 border-y-sky-900/20 border-r-sky-900/20 bg-[#173750]" :
                  card.color === "amber" ? "border-l-amber-500 border-y-amber-900/20 border-r-amber-900/20 bg-[#40351c]" :
                  "border-l-rose-500 border-y-rose-900/20 border-r-rose-900/20 bg-[#4a2a22]"
                }`}
              >
                <div className={`z-10 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-xl text-white shadow-md ${
                  card.color === "green" ? "bg-emerald-700" :
                  card.color === "blue" ? "bg-cyan-700" :
                  card.color === "amber" ? "bg-amber-500" : "bg-rose-700"
                }`}>
                  {card.icon}
                </div>
                <div className="relative z-10 min-w-0 self-center">
                  <h2 className="truncate text-[11px] font-semibold text-slate-200">{card.label}</h2>
                  <p className="mt-1 truncate text-[19px] font-black leading-tight tracking-tight text-white">{formatCompactCurrency(card.value)}</p>
                  <div className="mt-2 flex items-center gap-1 text-[11px] font-extrabold text-emerald-300">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
                    <span className="truncate">{card.trend}</span>
                  </div>
                  <p className="mt-0.5 text-[9px] font-medium text-slate-300">Based on saved bills</p>
                </div>
                <span aria-hidden="true" className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full border border-black/5 bg-white/65 text-[10px] text-slate-700">
                  <FiChevronRight />
                </span>
                <div aria-hidden="true" className={`absolute bottom-3 right-3 flex h-7 items-end gap-[3px] ${
                  card.color === "green" ? "text-emerald-300" :
                  card.color === "blue" ? "text-sky-300" :
                  card.color === "amber" ? "text-amber-300" : "text-rose-300"
                }`}>
                  {[11, 17, 13, 23].map((height, index) => (
                    <span key={index} className="w-[4px] rounded-t-sm bg-current" style={{ height: `${height}px` }} />
                  ))}
                </div>
              </article>
            ))}
          </section>
          <section aria-label="Search and filter bills" className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
            <label className="relative min-w-[220px] flex-1 sm:max-w-[480px]">
              <FiSearch aria-hidden="true" className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={billSearch}
                onChange={(event) => {
                  setCurrentPage(1);
                  setBillSearch(event.target.value);
                }}
                placeholder="Search bills by invoice, customer, phone..."
                aria-label="Search bills"
                className="h-[52px] w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-11 pr-4 text-sm text-slate-700 outline-none placeholder:text-slate-400 focus:border-[#00695C] focus:ring-2 focus:ring-emerald-100"
              />
            </label>
            <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
              <DateRangeFilter onApply={(range) => {
                setCurrentPage(1);
                setDateRange(range);
              }} />
              <select
                value={paymentFilter}
                onChange={(event) => {
                  setCurrentPage(1);
                  setPaymentFilter(event.target.value);
                }}
                aria-label="Filter bills by payment type"
                className="h-[52px] min-w-[160px] rounded-xl border border-slate-200 bg-slate-50/70 px-4 text-sm font-semibold text-slate-600 outline-none focus:border-[#00695C] focus:ring-2 focus:ring-emerald-100"
              >
                <option value="ALL">All Payment Types</option>
                <option value="FULL_PAYMENT">Full Payment</option>
                <option value="EXCHANGE_GOLD">Exchange Gold</option>
              </select>
              <div role="group" aria-label="Bill view" className="flex h-[52px] items-center rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setBillView("list")}
                  aria-label="Show bills as a list"
                  aria-pressed={billView === "list"}
                  className={`flex h-10 w-10 items-center justify-center rounded-lg transition ${billView === "list" ? "bg-[#004D40] text-white shadow-sm" : "text-slate-500 hover:bg-white"}`}
                >
                  <FiList size={19} />
                </button>
                <button
                  type="button"
                  onClick={() => setBillView("grid")}
                  aria-label="Show bills as cards"
                  aria-pressed={billView === "grid"}
                  className={`flex h-10 w-10 items-center justify-center rounded-lg transition ${billView === "grid" ? "bg-[#004D40] text-white shadow-sm" : "text-slate-500 hover:bg-white"}`}
                >
                  <FiGrid size={18} />
                </button>
              </div>
              <input
                ref={importFileRef}
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="hidden"
                onChange={importBillsFromExcel}
                aria-label="Choose billing import workbook"
              />
              <button
                type="button"
                onClick={() => importFileRef.current?.click()}
                disabled={importing || catalogLoading}
                title="Import new bills from the billing template. Imported bills start unpaid."
                className="inline-flex h-[52px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-bold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <FiUpload size={17} /> {importing ? "Importing..." : "Import Excel"}
              </button>
              <button
                type="button"
                onClick={exportBills}
                disabled={!visibleBills.length || importing}
                title="Export all bills matching the current filters, not only this page."
                className="inline-flex h-[52px] items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 text-sm font-bold text-emerald-800 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <FiDownload size={17} /> Export Excel
              </button>
            </div>
          </section>
          <section className="overflow-hidden rounded-xl border border-slate-100 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-5">
              <div>
                <h2 className="text-lg font-black text-[#07564B]">Recent invoices</h2>
                <p className="mt-1 text-sm text-slate-500">
                  {visibleBills.length} invoice{visibleBills.length === 1 ? "" : "s"} found
                </p>
              </div>
              <span className="rounded-lg border border-emerald-100 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
                {visibleBills.length} record{visibleBills.length === 1 ? "" : "s"}
              </span>
            </div>
            {billView === "list" ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1050px] text-left">
                <thead className="bg-[#00695C] text-xs uppercase tracking-wide text-white">
                  <tr>
                    <th className="px-4 py-4">S.No.</th>
                    <th className="px-4 py-4">Invoice</th>
                    <th className="px-4 py-4">Customer(s)</th>
                    <th className="px-4 py-4">Items</th>
                    <th className="px-4 py-4">Payment Type</th>
                    <th className="px-4 py-4">Date</th>
                    <th className="text-right px-4 py-4">Total</th>
                    <th className="text-right px-4 py-4">Paid / Due</th>
                    <th className="text-right px-4 py-4">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr><td colSpan="9" className="text-center text-sm text-slate-500 px-4 py-4">Loading bills...</td></tr>
                  ) : visibleBills.length === 0 ? (
                    <tr><td colSpan="9" className="text-center text-sm text-slate-500 px-4 py-4">{bills.length === 0 ? "No bills yet. Create your first bill." : "No bills match your search or payment filter."}</td></tr>
                  ) : paginatedBills.map((bill, index) => {
                    const billCustomers = decodeArray(bill.customers);
                    const billProducts = decodeArray(bill.products);
                    return (
                      <tr key={bill.id} className="text-sm">
                        <td className="text-slate-500 px-4 py-4">{(activePage - 1) * billsPerPage + index + 1}</td>
                        <td className="px-4 py-4">
                          <span className="font-bold text-[#00695C]">{bill.invoice_no}</span>
                          {bill.tack_order_no && (
                            <p className="mt-1 text-xs font-semibold text-emerald-700">Take Order: {bill.tack_order_no}</p>
                          )}
                        </td>
                        <td className="text-slate-700 px-4 py-4">
                          {billCustomers.map((customer) => customer.name).filter(Boolean).join(", ") || "Guest Customer"}
                          {billCustomers.some((customer) => customer.phone) && (
                            <p className="mt-1 text-xs text-slate-400">
                              {billCustomers.map((customer) => customer.phone).filter(Boolean).join(", ")}
                            </p>
                          )}
                        </td>
                        <td className="text-slate-600 px-4 py-4">{billProducts.length} item{billProducts.length === 1 ? "" : "s"}</td>
                        <td className="text-slate-600 px-4 py-4">{bill.payment_type === "EXCHANGE_GOLD" ? "Exchange Gold" : "Full Payment"}</td>
                        <td className="text-slate-500 px-4 py-4">{bill.created_at ? new Date(bill.created_at).toLocaleDateString("en-IN") : "—"}</td>
                        <td className="text-right font-bold text-slate-900 px-4 py-4">{currency(bill.total_amount)}</td>
                        <td className="text-right px-4 py-4">
                          <p className="font-bold text-emerald-700">{currency(bill.paid_amount)}</p>
                          {Number(bill.cash_refund_amount) > 0 && <p className="mt-1 text-xs font-semibold text-amber-700">Cash payout {currency(bill.cash_refund_amount)}</p>}
                          <p className={`mt-1 text-xs font-semibold ${Number(bill.balance_due) > 0 ? "text-rose-600" : Number(bill.cash_refund_amount) > 0 ? "text-amber-700" : "text-emerald-700"}`}>
                            {Number(bill.balance_due) > 0
                              ? `Due ${currency(bill.balance_due)}`
                              : Number(bill.cash_refund_amount) > 0 ? "Cash payout due" : `Fully paid ${currency(bill.balance_due)}`}
                          </p>
                          {Number(bill.balance_due) > 0 && (
                            <div className="mt-2 flex justify-end gap-2">
                              <button type="button" onClick={() => openCollectDue(bill)} className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-1 text-xs font-bold text-emerald-800 hover:bg-emerald-100">
                                <FiDollarSign size={13} /> Collect
                              </button>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-4">
                          <div className="flex justify-end gap-1">
                            <button type="button" onClick={() => setViewingBill(bill)} className="rounded-md p-2 text-sky-700 hover:bg-sky-50" aria-label={`View bill ${bill.invoice_no}`} title="View"><FiEye /></button>
                            <button type="button" onClick={() => printBill(bill)} className="rounded-md p-2 text-[#00695C] hover:bg-emerald-50" aria-label={`Print bill ${bill.invoice_no}`} title="Print"><FiPrinter /></button>
                            {bill.tack_order_id == null && <button type="button" onClick={() => deleteBill(bill)} className="rounded-md p-2 text-rose-600 hover:bg-rose-50" aria-label={`Delete bill ${bill.invoice_no}`} title="Delete"><FiTrash2 /></button>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            ) : (
              <div className="grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-3">
                {loading ? (
                  <p className="col-span-full py-10 text-center text-sm text-slate-500">Loading bills...</p>
                ) : visibleBills.length === 0 ? (
                  <p className="col-span-full py-10 text-center text-sm text-slate-500">{bills.length === 0 ? "No bills yet. Create your first bill." : "No bills match your search or payment filter."}</p>
                ) : paginatedBills.map((bill, index) => {
                  const billCustomers = decodeArray(bill.customers);
                  const billProducts = decodeArray(bill.products);
                  return (
                    <article key={bill.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-slate-400">Bill #{(activePage - 1) * billsPerPage + index + 1}</p>
                          <h2 className="mt-1 truncate font-bold text-[#00695C]">{bill.invoice_no}</h2>
                          {bill.tack_order_no && <p className="mt-1 truncate text-xs font-semibold text-emerald-700">Take Order: {bill.tack_order_no}</p>}
                        </div>
                        <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${bill.payment_type === "EXCHANGE_GOLD" ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}`}>
                          {bill.payment_type === "EXCHANGE_GOLD" ? "Exchange Gold" : "Full Payment"}
                        </span>
                      </div>
                      <div className="mt-4 space-y-2 border-t border-slate-100 pt-3 text-sm">
                        <p className="truncate text-slate-700">{billCustomers.map((customer) => customer.name).join(", ") || "No customer name"}</p>
                        <p className="text-slate-500">{billProducts.length} item{billProducts.length === 1 ? "" : "s"} · {bill.created_at ? new Date(bill.created_at).toLocaleDateString("en-IN") : "—"}</p>
                        <p className="text-xs text-slate-600">Method: {bill.payment_method || "Not specified"}</p>
                        <p className="text-lg font-extrabold text-slate-900">{currency(bill.total_amount)}</p>
                        <p className="text-xs text-slate-600">Paid {currency(bill.paid_amount)}</p>
                        {Number(bill.cash_refund_amount) > 0 && <p className="text-xs font-semibold text-amber-700">Cash payout {currency(bill.cash_refund_amount)}</p>}
                        <p className={`text-xs font-semibold ${Number(bill.balance_due) > 0 ? "text-rose-700" : Number(bill.cash_refund_amount) > 0 ? "text-amber-700" : "text-emerald-700"}`}>
                          {Number(bill.balance_due) > 0
                            ? `Balance due ${currency(bill.balance_due)}`
                            : Number(bill.cash_refund_amount) > 0 ? "Cash payout due" : `Fully paid ${currency(bill.balance_due)}`}
                        </p>
                      </div>
                      <div className="mt-3 flex justify-end gap-1 border-t border-slate-100 pt-2">
                        {Number(bill.balance_due) > 0 && (
                          <>
                            <button type="button" onClick={() => openCollectDue(bill)} className="inline-flex items-center gap-1 rounded-md px-2 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-50" title="Collect due"><FiDollarSign /> Collect</button>
                          </>
                        )}
                        <button type="button" onClick={() => setViewingBill(bill)} className="rounded-md p-2 text-sky-700 hover:bg-sky-50" aria-label={`View bill ${bill.invoice_no}`} title="View"><FiEye /></button>
                        <button type="button" onClick={() => printBill(bill)} className="rounded-md p-2 text-[#00695C] hover:bg-emerald-50" aria-label={`Print bill ${bill.invoice_no}`} title="Print"><FiPrinter /></button>
                        {bill.tack_order_id == null && <button type="button" onClick={() => deleteBill(bill)} className="rounded-md p-2 text-rose-600 hover:bg-rose-50" aria-label={`Delete bill ${bill.invoice_no}`} title="Delete"><FiTrash2 /></button>}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
            {!loading && visibleBills.length > 0 && (
              <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3">
                <p className="text-xs font-medium text-slate-500">
                  Showing {(activePage - 1) * billsPerPage + 1}–{Math.min(activePage * billsPerPage, visibleBills.length)} of {visibleBills.length} bills
                </p>
                {totalPages > 1 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCurrentPage((page) => Math.max(page - 1, 1))}
                      disabled={activePage <= 1}
                      aria-label="Previous bills page"
                      className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <FiChevronLeft size={16} />
                    </button>
                    <span className="min-w-20 text-center text-xs font-semibold text-slate-600">Page {activePage} of {totalPages}</span>
                    <button
                      type="button"
                      onClick={() => setCurrentPage((page) => Math.min(page + 1, totalPages))}
                      disabled={activePage >= totalPages}
                      aria-label="Next bills page"
                      className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <FiChevronRight size={16} />
                    </button>
                  </div>
                )}
              </footer>
            )}
          </section>
        </>
      ) : (
        <form ref={billingFormRef} onSubmit={saveBill} className="flex flex-col space-y-5 pb-24 lg:pb-0">
          <header className="relative isolate overflow-hidden rounded-3xl bg-gradient-to-br from-[#064A41] via-[#056458] to-[#087568] px-5 py-7 text-white shadow-lg shadow-emerald-950/10 sm:px-8 sm:py-8">
            <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-24 -z-10 h-64 w-64 rounded-full border-[30px] border-white/5" />
            <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 -z-10 w-1/2 bg-gradient-to-l from-white/[0.06] to-transparent" />
            <div className="relative flex flex-col items-start justify-between gap-5 sm:flex-row sm:items-end">
              <div>
                <button type="button" onClick={() => { resetForm(); navigate("/admin/billings"); }} className="mb-4 inline-flex min-h-9 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white/90 transition hover:border-white/35 hover:bg-white/15" aria-label="Back to bills"><FiArrowLeft /> Back to Bills</button>
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-200">Billing Management</p>
                <h1 className="mt-1 text-2xl font-extrabold tracking-tight sm:text-3xl">{editingBillId ? "Edit Bill" : "Create New Bill"}</h1>
                <p className="mt-2 max-w-2xl text-sm leading-relaxed text-white/75">{takeOrderBilling ? "Review the order details and save to create its bill." : "Add customer and product details, then choose the payment method."}</p>
              </div>
              <div className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-bold text-white">
                <FiCheckCircle /> {takeOrderBilling
                  ? paymentType === "EXCHANGE_GOLD" ? "Exchange credit applied; remainder due" : "Full payment"
                  : "Marked paid on save"}
              </div>
            </div>
          </header>

          <ol aria-label="Bill progress" className="grid grid-cols-4 gap-1.5 lg:hidden">
            {MOBILE_BILL_STEPS.map((step, index) => {
              const isActive = index === mobileBillStepIndex;
              const isComplete = index < mobileBillStepIndex;
              return (
                <li
                  key={step.id}
                  aria-current={isActive ? "step" : undefined}
                  className={`flex min-w-0 items-center justify-center gap-1 rounded-lg px-1 py-2 text-[10px] font-bold ${
                    isActive
                      ? "bg-emerald-50 text-emerald-800"
                      : isComplete
                        ? "bg-teal-50 text-teal-800"
                        : "bg-slate-50 text-slate-500"
                  }`}
                >
                  <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9px] text-white ${
                    isActive ? "bg-[#087768]" : isComplete ? "bg-teal-600" : "bg-slate-300"
                  }`}>{index + 1}</span>
                  <span className="truncate">{step.label}</span>
                </li>
              );
            })}
          </ol>

          <div className="contents lg:grid lg:items-start lg:gap-5 lg:grid-cols-2">
            <section className={`${mobileStepVisibility("customer")} order-5 space-y-4 rounded-xl border border-slate-100 bg-white p-5 shadow-sm lg:order-none`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div><h2 className="font-bold text-slate-900">Customer Details</h2><p className="text-xs text-slate-500">{takeOrderBilling ? "Customer details from the take order." : "Add everyone associated with this invoice."}</p></div>
              </div>
              {customers.map((customer, index) => (
                <div key={`customer-${index}`} className="space-y-3 rounded-lg border border-slate-100 p-4">
                  {!takeOrderBilling && customers.length > 1 && <div className="flex justify-end"><button type="button" onClick={() => setCustomers((rows) => rows.filter((_, rowIndex) => rowIndex !== index))} className="text-rose-500" aria-label={`Remove customer ${index + 1}`}><FiTrash2 /></button></div>}
                  {!takeOrderBilling && (
                    <label className="block text-xs font-semibold text-slate-600">
                      Saved customer (optional)
                      <select
                        value={customer.customer_id || ""}
                        onChange={(event) => selectRegisteredCustomer(index, event.target.value)}
                        disabled={registeredCustomersLoading}
                        className={inputClass}
                      >
                        <option value="">{registeredCustomersLoading ? "Loading saved customers..." : "Manual entry / choose later"}</option>
                        {registeredCustomers.map((registeredCustomer) => (
                          <option key={registeredCustomer.id} value={String(registeredCustomer.id)}>
                            {registeredCustomer.full_name} · {registeredCustomer.mobile}
                          </option>
                        ))}
                      </select>
                      <span className="mt-1 block font-normal text-slate-500">
                        Choose a saved profile to fill the details, or enter a customer manually below.
                      </span>
                    </label>
                  )}
                  <div className="grid gap-3 md:grid-cols-2">
                    <TextField label="Customer Name" value={customer.name} onChange={(value) => updateCustomerField(index, "name", value)} required placeholder="Enter customer name" readOnly={Boolean(takeOrderBilling)} />
                    <TextField label="Phone Number" value={customer.phone} onChange={(value) => updateCustomerField(index, "phone", value)} type="tel" required placeholder="Enter phone number" readOnly={Boolean(takeOrderBilling)} />
                    <TextField label="Email Address" value={customer.email} onChange={(value) => updateCustomerField(index, "email", value)} type="email" placeholder="Enter email address" readOnly={Boolean(takeOrderBilling)} />
                    <label className={labelClass}>
                      Address
                      <textarea
                        className={`${inputClass} min-h-20`}
                        value={customer.address}
                        onChange={(event) => updateCustomerField(index, "address", event.target.value)}
                        rows="2"
                        maxLength={500}
                        placeholder="Enter customer address"
                        readOnly={Boolean(takeOrderBilling)}
                      />
                    </label>
                  </div>
                </div>
              ))}
            </section>

            {takeOrderBilling ? (
              <section className={`${mobileStepVisibility("products")} order-1 space-y-3 rounded-xl border border-emerald-100 bg-emerald-50/60 p-5 shadow-sm lg:order-none`}>
                <h2 className="font-bold text-slate-900">Take Order Details</h2>
                <p className="text-sm text-slate-700">Order: <span className="font-semibold">{takeOrderBilling.order_no || `#${takeOrderBilling.id}`}</span></p>
                <p className="text-sm text-slate-600">Saved products, quantities, and prices are carried over from this order.</p>
                <div className="space-y-1 border-t border-emerald-100 pt-3 text-sm">
                  <p className="flex justify-between gap-3"><span>{paymentType === "FULL_PAYMENT" ? "Paid (full)" : "Advance applied"}</span><strong>{currency(billSummaryPaid)}</strong></p>
                  {paymentType === "EXCHANGE_GOLD" && <p className="flex justify-between gap-3"><span>Exchange credit</span><strong>{currency(exchangeCredit)}</strong></p>}
                  <p className={`flex justify-between gap-3 font-semibold ${billSummaryBalance > 0 ? "text-rose-700" : "text-emerald-700"}`}>
                    <span>Payment Status</span>
                    <strong className={billSummaryBalance > 0 ? "text-amber-700" : "text-emerald-700"}>
                      {billSummaryBalance > 0 ? "Partially Paid" : "Full Paid"}
                    </strong>
                  </p>
                  <p className="flex justify-between gap-3 font-semibold">
                    <span>Due Amount</span>
                    <strong className={billSummaryBalance > 0 ? "text-rose-700" : "text-emerald-700"}>
                      {currency(billSummaryBalance)}
                    </strong>
                  </p>
                </div>
              </section>
            ) : (
              <div className={`${mobileStepVisibility("products")} order-1 space-y-4 lg:order-none`}>
                <section className="flex min-h-[300px] flex-col space-y-4 rounded-xl border border-slate-100 bg-white p-5 shadow-sm">
                  <div>
                    <h2 className="font-bold text-slate-900">Add Product</h2>
                    <p className="text-xs text-slate-500">Choose a catalog product or enter an item manually for this bill.</p>
                  </div>
                  <div className="flex w-full rounded-lg border border-slate-200 bg-slate-50 p-1" role="group" aria-label="Product entry mode">
                    {[["catalog", "Catalog Product"], ["manual", "Manual Entry"]].map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setProductEntryMode(value)}
                        aria-pressed={productEntryMode === value}
                        className={`flex-1 rounded-md px-3 py-2 text-xs font-semibold transition ${productEntryMode === value ? "bg-[#00695C] text-white shadow-sm" : "text-slate-600 hover:bg-white"}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {productEntryMode === "catalog" ? (
                    <CatalogProductFields
                      product={productToAdd}
                      catalogProducts={catalogProducts}
                      loading={catalogLoading}
                      selectionId="new"
                      getProductPrice={getCurrentCatalogPrice}
                      onSelect={selectCatalogProduct}
                      onAdd={addCatalogProduct}
                    />
                  ) : (
                    <div className="space-y-4">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className={labelClass}>
                          Product Name<span className="ml-1 text-rose-500">*</span>
                          <select
                            className={inputClass}
                            value={manualProduct.product_name_id}
                            onChange={(event) => {
                              const selectedName = billingProductNames.find(
                                (item) => String(item.id) === event.target.value
                              );
                              setManualProduct((current) => ({
                                ...current,
                                product_name_id: selectedName ? String(selectedName.id) : "",
                                product_name: selectedName?.name_en || "",
                                product_name_ta: selectedName?.name_ta || ""
                              }));
                            }}
                          >
                            <option value="">Select a saved product name</option>
                            {billingProductNames.map((item) => (
                              <option key={item.id} value={item.id}>{item.name_en} — {item.name_ta}</option>
                            ))}
                          </select>
                          {billingProductNames.length === 0 && (
                            <span className="mt-1 block font-normal text-amber-700">
                              No active names available. <Link className="font-semibold underline" to="/admin/products/names">Add product names</Link>.
                            </span>
                          )}
                        </label>
                        <label className={labelClass}>
                          Product / Category (optional)
                          <select
                            className={inputClass}
                            value={manualProduct.category}
                            onChange={(event) => setManualProduct((current) => ({ ...current, category: event.target.value }))}
                          >
                            <option value="">Select product category</option>
                            {categories.map((category) => <option key={category.id || category.name} value={category.name}>{category.name}</option>)}
                          </select>
                        </label>
                        <label className={labelClass}>
                          Metal<span className="ml-1 text-rose-500">*</span>
                          <select
                            className={inputClass}
                            value={manualProduct.metal_type}
                            onChange={(event) => {
                              const selectedMetal = event.target.value;
                              const firstPurity = String(
                                metals.find((metal) => metal.status === "Active" && metal.name === selectedMetal)?.purity
                                  || ""
                              ).split(",").map((purity) => purity.trim()).filter(Boolean)[0];
                              const firstRate = metalRates.find((rate) => rate.metal_type === selectedMetal);
                              const selectedPurity = firstPurity || firstRate?.purity || "";
                              const displayPurity = selectedMetal === "Gold"
                                ? PURITY_LABELS[selectedPurity] || selectedPurity
                                : selectedPurity;
                              const selectedRate = findItemRate(metalRates, selectedMetal, displayPurity);
                              setManualProduct((current) => ({
                                ...current,
                                metal_type: selectedMetal,
                                purity: displayPurity,
                                rate_per_gram: selectedRate
                                  ? String(selectedRate.rate_per_unit ?? selectedRate.rate_per_gram ?? "")
                                  : ""
                              }));
                            }}
                          >
                            {manualMetalTypes.map((metal) => <option key={metal} value={metal}>{metal}</option>)}
                          </select>
                        </label>
                        <label className={labelClass}>
                          Purity<span className="ml-1 text-rose-500">*</span>
                          <select
                            className={inputClass}
                            value={manualProduct.purity}
                            onChange={(event) => {
                              const purity = event.target.value;
                              const rate = findItemRate(metalRates, manualProduct.metal_type, purity);
                              setManualProduct((current) => ({
                                ...current,
                                purity,
                                rate_per_gram: rate ? String(rate.rate_per_unit ?? rate.rate_per_gram ?? "") : current.rate_per_gram
                              }));
                            }}
                            disabled={manualPurityOptions.length === 0}
                          >
                            {manualPurityOptions.map((purity) => <option key={purity} value={purity}>{purity}</option>)}
                          </select>
                        </label>
                        <TextField
                          label="Gross Weight (g)"
                          type="number"
                          value={manualProduct.gross_weight}
                          onChange={(value) => setManualProduct((current) => ({ ...current, gross_weight: value }))}
                          requiredIndicator
                          min="0.001"
                          step="0.001"
                          placeholder="0.000"
                        />
                        <TextField
                          label="Stone Weight (g)"
                          type="number"
                          value={manualProduct.stone_weight}
                          onChange={(value) => setManualProduct((current) => ({ ...current, stone_weight: value }))}
                          min="0"
                          step="0.001"
                          placeholder="0.000"
                        />
                        <TextField
                          label="Net Weight (g)"
                          type="number"
                          value={manualNetWeight > 0 ? manualNetWeight.toFixed(3) : ""}
                          onChange={() => {}}
                          readOnly
                          placeholder="Gross weight minus stone weight"
                        />
                        <label className={labelClass}>
                          Making Charge Type
                          <select
                            className={inputClass}
                            value={manualProduct.making_charge_type}
                            onChange={(event) => setManualProduct((current) => ({ ...current, making_charge_type: event.target.value }))}
                          >
                            <option value="Percentage">Percentage (%)</option>
                            <option value="Fixed Amount">Fixed Amount (₹)</option>
                          </select>
                        </label>
                        <TextField
                          label={manualProduct.making_charge_type === "Percentage" ? "Making Charge (%)" : "Making Charge (₹)"}
                          type="number"
                          value={manualProduct.making_charge}
                          onChange={(value) => setManualProduct((current) => ({ ...current, making_charge: value }))}
                          requiredIndicator
                          min="0"
                          max={manualProduct.making_charge_type === "Percentage" ? "100" : undefined}
                          step="0.01"
                          placeholder={manualProduct.making_charge_type === "Percentage" ? "Enter percentage" : "Enter amount"}
                        />
                        <label className={labelClass}>
                          Wastage Type
                          <select
                            className={inputClass}
                            value={manualProduct.wastage_type}
                            onChange={(event) => setManualProduct((current) => ({ ...current, wastage_type: event.target.value }))}
                          >
                            <option value="Percentage">Percentage (%)</option>
                            <option value="Fixed Amount">Fixed Amount (₹)</option>
                          </select>
                        </label>
                        <TextField
                          label={manualProduct.wastage_type === "Percentage" ? "Wastage (%)" : "Wastage Amount (₹)"}
                          type="number"
                          value={manualProduct.wastage}
                          onChange={(value) => setManualProduct((current) => ({ ...current, wastage: value }))}
                          requiredIndicator
                          min="0"
                          max={manualProduct.wastage_type === "Percentage" ? "100" : undefined}
                          step="0.01"
                          placeholder={manualProduct.wastage_type === "Percentage" ? "Enter percentage" : "Enter amount"}
                        />
                        <TextField
                          label="Rate / Gram (₹)"
                          type="number"
                          value={manualProduct.rate_per_gram}
                          onChange={(value) => setManualProduct((current) => ({ ...current, rate_per_gram: value }))}
                          requiredIndicator
                          min="0.01"
                          step="0.01"
                          placeholder="Enter rate per gram"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-emerald-50 px-4 py-3">
                        <p className="text-xs text-slate-600">
                          Estimated item total: <strong className="text-base text-[#00695C]">{currency(manualProductPrice)}</strong>
                        </p>
                        <button
                          type="button"
                          onClick={addManualProduct}
                          className="inline-flex items-center gap-2 rounded-lg bg-[#00695C] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#008577]"
                        >
                          <FiPlus aria-hidden="true" /> Add Manual Product
                        </button>
                      </div>
                    </div>
                  )}
                </section>
              </div>
            )}
          </div>

          <section className={`${mobileStepVisibility("products")} order-2 mt-5 w-full space-y-4 rounded-xl border border-slate-100 bg-white p-5 shadow-sm lg:order-none`}>
            <div>
              <h2 className="font-bold text-slate-900">Products in Bill</h2>
              <p className="text-xs text-slate-500">{takeOrderBilling ? "Products, quantities, and prices from the selected take order." : "Products you add will appear in this table."}</p>
            </div>
            {products.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500">No products have been added to this bill.</p>
            ) : (
              <div className="w-full overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full min-w-[1200px] border-collapse text-left">
                  <thead className="bg-gradient-to-r from-[#07564B] via-[#064A41] to-[#043D37] text-xs uppercase tracking-wide text-white">
                    <tr>
                      <th className="font-semibold px-4 py-4">Product</th>
                      <th className="text-right font-semibold px-4 py-4">Qty</th>
                      <th className="font-semibold px-4 py-4">Category</th>
                      <th className="font-semibold px-4 py-4">Metal</th>
                      <th className="font-semibold px-4 py-4">Purity</th>
                      <th className="text-right font-semibold px-4 py-4">Making Charge</th>
                      <th className="text-right font-semibold px-4 py-4">Gross Weight</th>
                      <th className="text-right font-semibold px-4 py-4">Stone Weight</th>
                      <th className="text-right font-semibold px-4 py-4">Wastage</th>
                      <th className="text-right font-semibold px-4 py-4">Net Weight</th>
                      <th className="text-right font-semibold px-4 py-4">Gram Rate</th>
                      <th className="font-semibold px-4 py-4">Amount</th>
                      {!takeOrderBilling && <th className="text-right font-semibold px-4 py-4">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {products.map((savedProduct, index) => {
                      const product = getProductWithCatalogDetails(savedProduct);
                      const productImage = getProductImage(product);
                      return (
                      <tr key={`${product.product_id}-${index}`}>
                        <td className="px-4 py-4">
                          <div className="flex items-center gap-3">
                            {!product.manual_entry && (
                              <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50 text-slate-300">
                                <FiImage size={18} aria-hidden="true" />
                                {productImage && (
                                  <img
                                    src={productImage}
                                    alt={product.product_name || "Product"}
                                    className="absolute inset-0 h-full w-full object-cover"
                                    onError={(event) => { event.currentTarget.style.display = "none"; }}
                                  />
                                )}
                              </div>
                            )}
                            <span className="text-sm font-medium text-slate-800">
                              {product.product_name}
                              {product.product_name_ta && <span lang="ta" className="block text-xs font-normal text-slate-500">{product.product_name_ta}</span>}
                            </span>
                          </div>
                        </td>
                        <td className="text-right text-sm text-slate-700 px-4 py-4">{Number(product.quantity) || 1}</td>
                        <td className="text-sm text-slate-700 px-4 py-4">{product.category || "—"}</td>
                        <td className="text-sm text-slate-700 px-4 py-4">{product.metal_type || "—"}</td>
                        <td className="text-sm text-slate-700 px-4 py-4">{product.purity || "—"}</td>
                        <td className="text-right text-sm text-slate-700 px-4 py-4">{formatMakingCharge(product)}</td>
                        <td className="text-right text-sm text-slate-700 px-4 py-4">{formatWeight(product.gross_weight, "g")}</td>
                        <td className="text-right text-sm text-slate-700 px-4 py-4">{formatWeight(product.stone_weight, "g")}</td>
                        <td className="text-right text-sm text-slate-700 px-4 py-4">{formatWastage(product)}</td>
                        <td className="text-right text-sm text-slate-700 px-4 py-4">{product.net_gold_weight == null ? "—" : formatWeight(product.net_gold_weight, "g")}</td>
                        <td className="text-right text-sm text-slate-700 px-4 py-4">{product.rate_per_gram == null ? "—" : `${currency(product.rate_per_gram)} / ${product.rate_unit || "gram"}`}</td>
                        <td className="text-sm font-semibold text-slate-800 px-4 py-4">{currency(product.price)}</td>
                        {!takeOrderBilling && (
                          <td className="text-right px-4 py-4">
                            <button type="button" onClick={() => setProducts((rows) => rows.filter((_, rowIndex) => rowIndex !== index))} className="rounded-md p-2 text-rose-500 hover:bg-rose-50" aria-label={`Remove product ${index + 1}`}><FiTrash2 /></button>
                          </td>
                        )}
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section ref={paymentSectionRef} className={`${mobileStepVisibility("payment")} order-3 space-y-4 rounded-xl border border-slate-100 bg-white p-5 shadow-sm lg:order-none`}>
            <div><h2 className="font-bold text-slate-900">Payment Type</h2><p className="text-xs text-slate-500">{takeOrderBilling ? "Choose Full Payment or Exchange Gold. Exchange credit reduces the remaining amount due." : "GST is calculated using the rate entered below."}</p></div>
            {takeOrderBilling ? (
              <div className="space-y-4 rounded-lg bg-slate-50 p-4">
                <div className="flex flex-wrap gap-3">
                  {[["FULL_PAYMENT", "Full Payment"], ["EXCHANGE_GOLD", "Exchange Gold"]].map(([value, label]) => (
                    <label key={value} className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-4 py-3 text-sm font-semibold ${paymentType === value ? "border-[#008577] bg-emerald-50 text-[#00695C]" : "border-slate-200 bg-white text-slate-600"}`}>
                      <input type="radio" name="take_order_payment_type" value={value} checked={paymentType === value} onChange={() => setPaymentType(value)} className="accent-[#008577]" />
                      {label}
                    </label>
                  ))}
                </div>
                <div className="grid gap-2 border-t border-slate-200 pt-3 text-sm sm:grid-cols-3">
                  <p><span className="text-slate-500">{paymentType === "FULL_PAYMENT" ? "Paid (full):" : "Advance applied:"}</span> <strong>{currency(billSummaryPaid)}</strong></p>
                  {paymentType === "EXCHANGE_GOLD" && <p><span className="text-slate-500">Exchange credit:</span> <strong>{currency(exchangeCredit)}</strong></p>}
                  <p>
                    <span className="text-slate-500">Payment Status:</span>{" "}
                    <strong className={billSummaryBalance > 0 ? "text-amber-700" : "text-emerald-700"}>
                      {billSummaryBalance > 0 ? "Partially Paid" : "Full Paid"}
                    </strong>
                  </p>
                  
                </div>
              </div>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
                  <div className="flex flex-wrap gap-3">
                    {[["FULL_PAYMENT", "Full Payment"], ["EXCHANGE_GOLD", "Exchange Gold"]].map(([value, label]) => (
                      <label key={value} className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-4 py-3 text-sm font-semibold ${paymentType === value ? "border-[#008577] bg-emerald-50 text-[#00695C]" : "border-slate-200 text-slate-600"}`}>
                        <input type="radio" name="payment_type" value={value} checked={paymentType === value} onChange={() => setPaymentType(value)} className="accent-[#008577]" />{label}
                      </label>
                    ))}
                  </div>
                  <label className={`${labelClass} sm:max-w-xs`}>
                    Payment Method
                    <select required value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)} className={inputClass}>
                      {PAYMENT_METHODS.map((method) => <option key={method} value={method}>{method}</option>)}
                    </select>
                  </label>
                </div>
              </>
            )}
            {paymentType === "EXCHANGE_GOLD" && (
              <div className="space-y-4 rounded-lg border border-amber-200 bg-amber-50/40 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div><h3 className="font-bold text-slate-800">Exchange Gold Items</h3><p className="text-xs text-slate-500">Enter each rate manually; today&apos;s rate is shown as a hint.</p></div>
                  <button type="button" onClick={() => setExchanges((rows) => [...rows, { ...EMPTY_EXCHANGE }])} className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 px-3 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100"><FiPlus /> Add Multiple Exchange Items</button>
                </div>
                {exchanges.map((exchange, index) => (
                  <div key={`exchange-${index}`} className="space-y-3 rounded-lg border border-amber-100 bg-white p-4">
                    <div className="flex justify-end"><button type="button" onClick={() => setExchanges((rows) => rows.filter((_, rowIndex) => rowIndex !== index))} className="text-rose-500" aria-label={`Remove exchange item ${index + 1}`}><FiTrash2 /></button></div>
                    <ItemFields
                      item={exchange}
                      categories={categories}
                      metalRates={metalRates}
                      exchange
                      onChange={(field, value) => updateRow(setExchanges, index, field, value)}
                      onCategorySelect={(value, isOther) => setExchanges((rows) => rows.map((row, rowIndex) => rowIndex === index ? {
                        ...row,
                        category_is_other: isOther,
                        category: isOther ? "" : value
                      } : row))}
                      onMetalSelect={(metalType, purity) => setExchanges((rows) => rows.map((row, rowIndex) => rowIndex === index ? {
                        ...row,
                        metal_type: metalType,
                        purity,
                        rate_per_unit: ""
                      } : row))}
                    />
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className={`${mobileStepVisibility("summary")} order-4 ml-auto w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_16px_40px_rgba(15,23,42,0.12)] lg:order-none`}>
            <div className="flex items-center justify-between bg-linear-to-r from-[#00655d] to-[#0b7d72] px-6 py-5 text-white">
              <div>
                <p className="text-[11px] font-black uppercase tracking-[0.22em] text-white/75">Final review</p>
                <h2 className="mt-1 text-xl font-black">Bill Summary</h2>
              </div>
              <span className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/15 bg-white/10">
                <FiFileText size={21} aria-hidden="true" />
              </span>
            </div>
            <div className="space-y-4 p-6">
              <div className="flex items-center justify-between text-base text-slate-600">
                <span>Sub-Total</span>
                <span className="font-medium text-slate-800">{currency(subtotal)}</span>
              </div>
              <label className="flex items-center justify-between gap-5 text-sm font-medium text-slate-600">
                <span>Discount (₹)</span>
                <input
                  className="h-12 w-44 rounded-xl border border-slate-200 bg-white px-4 text-right text-base font-semibold text-slate-500 outline-none transition focus:border-[#008577] focus:ring-2 focus:ring-emerald-100"
                  type="number"
                  min="0"
                  max={subtotal}
                  step="1"
                  value={discountInput}
                  onChange={(event) => setDiscountInput(event.target.value)}
                  placeholder="0"
                  aria-invalid={!validDiscount}
                />
              </label>
              {!validDiscount && <p className="text-xs font-semibold text-rose-600">{takeOrderBilling ? "Discount and exchange credit cannot exceed the products subtotal." : "Discount cannot exceed the products subtotal."}</p>}
              {paymentType === "EXCHANGE_GOLD" && <div className="flex justify-between text-sm text-emerald-700"><span>Exchange Amount</span><span>−{currency(exchangeCredit)}</span></div>}
              <div className="flex justify-between text-sm font-medium text-emerald-700">
                <span>Discount applied</span>
                <span>−{currency(validDiscount ? discountAmount : 0)}</span>
              </div>

              <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-4 sm:grid-cols-2">
                <label className="text-sm font-medium text-slate-600">
                  <span>GST percentage</span>
                  <span className="mt-2 flex h-12 items-center rounded-xl border border-slate-200 bg-white px-3 focus-within:border-[#008577] focus-within:ring-2 focus-within:ring-emerald-100">
                    <input
                      className="min-w-0 flex-1 bg-transparent text-right text-base font-semibold text-slate-800 outline-none"
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      value={gstRateInput}
                      onChange={(event) => setGstRateInput(event.target.value)}
                      placeholder="0"
                      aria-invalid={!validGst}
                    />
                    <span className="ml-2 font-bold text-slate-400">%</span>
                  </span>
                </label>
                <label className="text-sm font-medium text-slate-600">
                  <span>Tax mode</span>
                  <select
                    value={taxMode}
                    onChange={(event) => setTaxMode(event.target.value)}
                    className="mt-2 h-12 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold text-slate-800 outline-none"
                    aria-label="Tax mode"
                  >
                    <option value="exclusive">Tax Exclusive</option>
                    <option value="inclusive">Tax Inclusive</option>
                  </select>
                </label>
              </div>

              <div className="flex justify-between text-sm text-slate-600">
                <span>GST ({gstRateInput || "0"}%, Tax {taxMode === "inclusive" ? "Inclusive" : "Exclusive"})</span>
                <span>{validDiscount && validGst ? currency(billSummaryGst) : "—"}</span>
              </div>
              <div className="flex items-center justify-between rounded-2xl border border-emerald-100 bg-emerald-50/70 px-5 py-4">
                <div>
                  <p className="text-sm font-black uppercase tracking-wide text-slate-700">Total Bill</p>
                  <p className="mt-1 text-xs text-slate-500">Including applicable taxes</p>
                </div>
                <p className="text-2xl font-black text-[#00695C]">{validDiscount && validGst ? currency(billSummaryTotal) : "—"}</p>
              </div>
              {takeOrderBilling ? (
                <>
                  <div className="flex justify-between text-sm font-semibold text-emerald-700">
                    <span>Paid (advance)</span>
                    <span>{currency(billSummaryPaid)}</span>
                  </div>
                  <div className="flex justify-between border-t border-slate-100 pt-4 text-base font-extrabold text-slate-900">
                    <span>Payment Status</span>
                    <span className={billSummaryBalance > 0 ? "text-amber-700" : "text-emerald-700"}>
                      {validDiscount && validGst ? (billSummaryBalance > 0 ? "Partially Paid" : "Full Paid") : "—"}
                    </span>
                  </div>
                  <div className="flex justify-between text-base font-extrabold text-slate-900">
                    <span>Due Amount</span>
                    <span className={billSummaryBalance > 0 ? "text-rose-700" : "text-emerald-700"}>
                      {validDiscount && validGst ? currency(billSummaryBalance) : "—"}
                    </span>
                  </div>
                </>
              ) : (
                <>
                  {cashRefundAmount > 0 ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                      <div className="flex justify-between text-sm font-bold text-amber-900">
                        <span>Cash payout to customer</span>
                        <span>{currency(cashRefundAmount)}</span>
                      </div>
                      <p className="mt-1 text-xs text-amber-800">Exchange value is higher than this bill. Pay the difference to the customer in cash.</p>
                    </div>
                  ) : (
                    <>
                      <label className="flex items-center justify-between gap-5 text-sm font-medium text-slate-600">
                        <span>Cash collected now</span>
                        <input
                          className="h-12 w-44 rounded-xl border border-slate-200 bg-white px-4 text-right text-base font-semibold text-slate-800 outline-none transition focus:border-[#008577] focus:ring-2 focus:ring-emerald-100"
                          type="number"
                          min="0"
                          max={total}
                          step="1"
                          value={cashCollectedInput}
                          onChange={(event) => {
                            setCashCollectedManuallyEdited(true);
                            setCashCollectedInput(event.target.value);
                          }}
                          placeholder="0"
                          aria-invalid={!validCashCollected}
                        />
                      </label>
                      {!validCashCollected && <p className="text-xs font-semibold text-rose-600">Cash collected cannot exceed the total bill.</p>}
                    </>
                  )}
                  <div className="flex justify-between border-t border-slate-100 pt-4 text-base font-extrabold text-slate-900">
                    <span>Balance Due</span>
                    <span>{validDiscount && validGst && validCashCollected ? currency(balanceDue) : "—"}</span>
                  </div>
                </>
              )}
            </div>
          </section>
          <footer className="hidden justify-end lg:flex">
            <button type="submit" disabled={saving || !validGst || !validDiscount || !validCashCollected || (paymentType === "EXCHANGE_GOLD" && ((takeOrderBilling && exchangeCredit > subtotal) || !exchanges.length || exchangeExceedsTakeOrderBalance))} className="inline-flex items-center gap-2 rounded-lg bg-[#00695C] px-5 py-3 text-sm font-bold text-white hover:bg-[#008577] disabled:cursor-not-allowed disabled:opacity-60"><FiSave />{saving ? (editingBillId ? "Updating Bill..." : "Saving Bill...") : (editingBillId ? "Update Bill" : "Save Bill")}</button>
          </footer>
          <div className="fixed inset-x-0 bottom-0 z-50 border-t border-slate-200 bg-white/95 p-3 shadow-[0_-8px_24px_rgba(26,67,55,0.12)] backdrop-blur lg:hidden">
            <div className="mx-auto flex w-full max-w-2xl gap-2">
              {mobileBillStepIndex > 0 && (
                <button
                  type="button"
                  onClick={() => changeMobileBillStep(MOBILE_BILL_STEPS[mobileBillStepIndex - 1].id)}
                  className="shrink-0 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-700"
                >
                  Back
                </button>
              )}
              <button
                type="button"
                onClick={mobileBillStepIndex < MOBILE_BILL_STEPS.length - 1
                  ? goToNextMobileBillStep
                  : () => billingFormRef.current?.requestSubmit()}
                disabled={mobileBillStepIndex === MOBILE_BILL_STEPS.length - 1 && (saving || !validGst || !validDiscount || !validCashCollected || (paymentType === "EXCHANGE_GOLD" && ((takeOrderBilling && exchangeCredit > subtotal) || !exchanges.length || exchangeExceedsTakeOrderBalance)))}
                className="flex min-w-0 flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#087768] to-[#064a40] px-4 py-3 text-sm font-extrabold text-white shadow-lg shadow-emerald-950/20 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {mobileBillStepIndex < MOBILE_BILL_STEPS.length - 1 ? (
                  <>
                    {MOBILE_BILL_STEPS[mobileBillStepIndex].actionLabel}
                    <FiArrowLeft className="rotate-180" aria-hidden="true" />
                  </>
                ) : (
                  <>
                    <FiSave />
                    {saving ? (editingBillId ? "Updating Bill..." : "Saving Bill...") : (editingBillId ? "Update Bill" : "Save Bill")}
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      )}
      {viewingBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setViewingBill(null);
        }}>
          <section role="dialog" aria-modal="true" aria-labelledby="bill-view-title" className="max-h-[90vh] w-full max-w-3xl space-y-5 overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <header className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-slate-500">Bill Details</p>
                <h2 id="bill-view-title" className="mt-1 text-xl font-extrabold text-slate-900">{viewingBill.invoice_no}</h2>
                {viewingBill.tack_order_no && <p className="mt-1 text-sm font-semibold text-emerald-700">Take Order No: {viewingBill.tack_order_no}</p>}
              </div>
              <button type="button" onClick={() => setViewingBill(null)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Close bill details"><FiX /></button>
            </header>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-lg bg-slate-50 p-4">
                <h3 className="mb-2 text-sm font-bold text-slate-800">Customer(s)</h3>
                {decodeArray(viewingBill.customers).map((customer, index) => (
                  <div key={`${customer.email || customer.name}-${index}`} className="mb-3 text-sm text-slate-600 last:mb-0">
                    <p className="font-semibold text-slate-800">{customer.name}</p>
                    {customer.phone && <p>{customer.phone}</p>}
                    {customer.email && <p>{customer.email}</p>}
                    {customer.address && <p>{customer.address}</p>}
                  </div>
                ))}
              </div>
              <div className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
                <h3 className="mb-2 font-bold text-slate-800">Bill Information</h3>
                <p>Payment Type: {viewingBill.payment_type === "EXCHANGE_GOLD" ? "Exchange Gold" : "Full Payment"}</p>
                <p>Payment Method: {viewingBill.payment_method || "Not specified"}</p>
                <p>Date: {viewingBill.created_at ? new Date(viewingBill.created_at).toLocaleDateString("en-IN") : "—"}</p>
              </div>
            </div>
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full min-w-[1450px] text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-4">S.No.</th>
                    <th className="px-4 py-4">Item</th>
                    <th className="text-right px-4 py-4">Qty</th>
                    <th className="px-4 py-4">Category</th>
                    <th className="px-4 py-4">Metal</th>
                    <th className="px-4 py-4">Purity</th>
                    <th className="text-right px-4 py-4">Making Charge</th>
                    <th className="text-right px-4 py-4">Gross Weight</th>
                    <th className="text-right px-4 py-4">Stone Weight</th>
                    <th className="text-right px-4 py-4">Wastage</th>
                    <th className="text-right px-4 py-4">Net Weight</th>
                    <th className="text-right px-4 py-4">Rate</th>
                    <th className="text-right px-4 py-4">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {decodeArray(viewingBill.products).map((savedProduct, index) => {
                    const product = getProductWithCatalogDetails(savedProduct);
                    const productImage = getProductImage(product);
                    return (
                      <tr key={`view-product-${index}`}>
                        <td className="text-slate-500 px-4 py-4">{index + 1}</td>
                        <td className="px-4 py-4">
                          <div className="flex items-center gap-2">
                            {!product.manual_entry && (
                              <div className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-slate-200 bg-slate-50 text-slate-300">
                                <FiImage size={16} aria-hidden="true" />
                                {productImage && (
                                  <img
                                    src={productImage}
                                    alt={product.product_name || "Product"}
                                    className="absolute inset-0 h-full w-full object-cover"
                                    onError={(event) => { event.currentTarget.style.display = "none"; }}
                                  />
                                )}
                              </div>
                            )}
                            <span>
                              {product.product_name}
                              {product.product_name_ta && <span lang="ta" className="block text-xs text-slate-500">{product.product_name_ta}</span>}
                            </span>
                          </div>
                        </td>
                        <td className="text-right px-4 py-4">{Number(product.quantity) || 1}</td>
                        <td className="px-4 py-4">{product.category || "—"}</td>
                        <td className="px-4 py-4">{product.metal_type || "—"}</td>
                        <td className="px-4 py-4">{product.purity || "—"}</td>
                        <td className="text-right px-4 py-4">{formatMakingCharge(product)}</td>
                        <td className="text-right px-4 py-4">{formatWeight(product.gross_weight, "g")}</td>
                        <td className="text-right px-4 py-4">{formatWastage(product)}</td>
                        <td className="text-right px-4 py-4">{formatWeight(product.net_gold_weight, "g")}</td>
                        <td className="text-right px-4 py-4">{product.rate_per_gram == null ? "—" : `${currency(product.rate_per_gram)} / ${product.rate_unit || "gram"}`}</td>
                        <td className="text-right px-4 py-4">{currency(product.price)}</td>
                      </tr>
                    );
                  })}
                  {decodeArray(viewingBill.exchanges).map((exchange, index) => (
                    <tr key={`view-exchange-${index}`} className="text-rose-700">
                      <td className="text-slate-500 px-4 py-4">{decodeArray(viewingBill.products).length + index + 1}</td>
                      <td className="px-4 py-4">{exchange.product_name || "Exchange item"}</td>
                      <td className="text-right px-4 py-4">1</td>
                      <td className="px-4 py-4">{exchange.category || "—"}</td>
                      <td className="px-4 py-4">{exchange.metal_type || "—"}</td>
                      <td className="px-4 py-4">{exchange.purity}</td>
                      <td className="text-right px-4 py-4">—</td>
                      <td className="text-right px-4 py-4">{formatWeight(exchange.weight, exchange.weight_unit === "carat" ? "carat" : "g")}</td>
                      <td className="text-right px-4 py-4">—</td>
                      <td className="text-right px-4 py-4">{formatWeight(exchange.wastage_weight, exchange.weight_unit === "carat" ? "carat" : "g")}</td>
                      <td className="text-right px-4 py-4">{formatWeight(exchange.net_weight, exchange.weight_unit === "carat" ? "carat" : "g")}</td>
                      <td className="text-right px-4 py-4">{currency(exchange.rate_per_unit)} / {exchange.rate_unit || "gram"}</td>
                      <td className="text-right font-semibold px-4 py-4">−{currency(exchange.credit_amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="ml-auto max-w-sm space-y-2 text-sm">
              <div className="flex justify-between text-slate-600"><span>Sub-Total</span><span>{currency(viewingBill.sub_total)}</span></div>
              {Number(viewingBill.discount_amount) > 0 && <div className="flex justify-between text-emerald-700"><span>Discount</span><span>−{currency(viewingBill.discount_amount)}</span></div>}
              {decodeArray(viewingBill.exchanges).length > 0 && <div className="flex justify-between text-amber-700"><span>Exchange Amount</span><span>−{currency(decodeArray(viewingBill.exchanges).reduce((sum, item) => sum + (Number(item.credit_amount) || 0), 0))}</span></div>}
              <div className="flex justify-between text-slate-600"><span>GST</span><span>{currency(viewingBill.gst_amount)}</span></div>
              <div className="flex justify-between border-t border-slate-200 pt-2 text-lg font-extrabold text-slate-900"><span>Total</span><span>{currency(viewingBill.total_amount)}</span></div>
              {Number(viewingBill.cash_refund_amount) > 0 && <div className="flex justify-between font-bold text-amber-800"><span>Cash payout to customer</span><span>{currency(viewingBill.cash_refund_amount)}</span></div>}
              <div className="flex justify-between text-emerald-700"><span>Paid</span><span>{currency(viewingBill.paid_amount)}</span></div>
              <div className="flex justify-between font-bold text-rose-700"><span>Balance Due</span><span>{currency(viewingBill.balance_due)}</span></div>
              {Number(viewingBill.balance_due) > 0 && (
                <div className="flex flex-wrap justify-end gap-2 pt-2">
                  <button type="button" onClick={() => openCollectDue(viewingBill)} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800">
                    <FiDollarSign /> Collect Due
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
      {collectingBill && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/60 p-4" role="presentation">
          <form
            onSubmit={submitDuePayment}
            className="w-full max-w-xl space-y-4 rounded-2xl bg-white p-5 shadow-2xl sm:p-6"
            role="dialog"
            aria-modal="true"
            aria-label={`Collect due for ${collectingBill.invoice_no}`}
          >
            <header className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-xl font-black text-slate-900">Collect Due Payment</h2>
                <p className="mt-1 text-sm text-slate-500">{collectingBill.invoice_no} · {decodeArray(collectingBill.customers).map((customer) => customer.name).filter(Boolean).join(", ") || "Guest customer"}</p>
              </div>
              <button type="button" onClick={() => setCollectingBill(null)} disabled={paymentSaving} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Close payment dialog"><FiX /></button>
            </header>
            <div className="rounded-xl bg-rose-50 p-4">
              <p className="text-xs font-bold uppercase tracking-wide text-rose-700">Current amount due</p>
              <p className="mt-1 text-2xl font-black text-rose-800">{currency(collectingBill.balance_due)}</p>
            </div>
            <label className="block text-sm font-semibold text-slate-700">
              Collection Amount (₹)
              <input
                type="number"
                min="0.01"
                max={collectingBill.balance_due}
                step="0.01"
                required
                autoFocus
                value={paymentForm.amount}
                onChange={(event) => setPaymentForm((current) => ({ ...current, amount: event.target.value }))}
                className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-[#008577] focus:ring-2 focus:ring-emerald-100"
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-semibold text-slate-700">
                Payment Date
                <input
                  type="date"
                  required
                  value={paymentForm.payment_date}
                  onChange={(event) => setPaymentForm((current) => ({ ...current, payment_date: event.target.value }))}
                  className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-normal outline-none focus:border-[#008577] focus:ring-2 focus:ring-emerald-100"
                />
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                Payment Method
                <select
                  required
                  value={paymentForm.payment_method}
                  onChange={(event) => setPaymentForm((current) => ({ ...current, payment_method: event.target.value }))}
                  className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-normal outline-none focus:border-[#008577] focus:ring-2 focus:ring-emerald-100"
                >
                  {PAYMENT_METHODS.map((method) => <option key={method} value={method}>{method}</option>)}
                </select>
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                Reference Number (optional)
                <input
                  maxLength={100}
                  value={paymentForm.reference_number}
                  onChange={(event) => setPaymentForm((current) => ({ ...current, reference_number: event.target.value }))}
                  className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-normal outline-none focus:border-[#008577] focus:ring-2 focus:ring-emerald-100"
                />
              </label>
            </div>
            <p className="text-xs text-slate-500">The payment will be posted to the default active fund account, and the bill’s due amount will update automatically.</p>
            <footer className="flex justify-end gap-2 border-t border-slate-100 pt-4">
              <button type="button" onClick={() => setCollectingBill(null)} disabled={paymentSaving} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50">Cancel</button>
              <button type="submit" disabled={paymentSaving} className="inline-flex items-center gap-2 rounded-lg bg-[#00695C] px-5 py-2 text-sm font-bold text-white hover:bg-[#008577] disabled:opacity-60">
                <FiDollarSign /> {paymentSaving ? "Recording..." : "Record Payment"}
              </button>
            </footer>
          </form>
        </div>
      )}
    </main>
  );
}
