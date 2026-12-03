import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, CheckCircle2, Plus, Trash2 } from "lucide-react";
import { toast } from "react-hot-toast";
import { useNavigate, useParams } from "react-router-dom";
import api from "../../api";
import useGoldRates from "../../PrivateRouter/useGoldRates";
import { formatCurrency as currency } from "../../utils/currency";
import { getProductImageUrl } from "../../Components/Home/productDisplay";

const EMPTY_EXCHANGE = {
  category: "",
  category_is_other: false,
  metal_type: "Gold",
  purity: "22K",
  weight: "",
  wastage_weight: "",
  rate_per_unit: ""
};
const PURITY_LABELS = { "999": "24K", "916": "22K", "833": "20K", "750": "18K", "585": "14K" };
const inputClass = "mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-[#008577] focus:ring-2 focus:ring-emerald-100";
const labelClass = "block text-xs font-semibold text-slate-600";

function parseOrder(value) {
  const parseValue = (field, label) => {
    if (typeof field !== "string") return field;
    try {
      return JSON.parse(field);
    } catch {
      throw new TypeError(`This order contains invalid ${label}.`);
    }
  };
  const customer = parseValue(value.customer, "customer details");
  const items = parseValue(value.items, "product details");
  if (!customer || typeof customer !== "object" || Array.isArray(customer)) {
    throw new TypeError("This order contains invalid customer details.");
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw new TypeError("This order contains an invalid products list.");
  }
  return { ...value, customer, items };
}

function getPurityLabel(metalType, purity) {
  const value = String(purity || "");
  return metalType === "Gold" ? PURITY_LABELS[value] || value : value;
}

function findRate(rates, metalType, purity) {
  return rates.find((rate) => (
    String(rate.metal_type).toLowerCase() === String(metalType).toLowerCase()
    && getPurityLabel(rate.metal_type, rate.purity).toLowerCase() === String(purity).toLowerCase()
  ));
}

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function moneyValue(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function ExchangeFields({ item, index, categories, rates, onChange, onCategoryChange, onMetalChange }) {
  const metalRates = rates.filter((rate) => (
    String(rate.metal_type).toLowerCase() === String(item.metal_type).toLowerCase()
  ));
  const purityOptions = [...new Set(metalRates.map((rate) => getPurityLabel(rate.metal_type, rate.purity)))];
  const selectedRate = findRate(rates, item.metal_type, item.purity);
  const rateUnit = selectedRate?.rate_unit || (item.metal_type === "Diamond" ? "carat" : "gram");
  const dailyRate = Number(selectedRate?.rate_per_unit ?? selectedRate?.rate_per_gram) || 0;
  const enteredRate = item.rate_per_unit === "" ? dailyRate : Number(item.rate_per_unit) || 0;
  const weight = Number(item.weight) || 0;
  const wastageWeight = Number(item.wastage_weight) || 0;
  const netWeight = Math.round(Math.max(0, weight - wastageWeight) * 1000) / 1000;
  const amount = roundMoney(netWeight * enteredRate);
  const metalTypes = [...new Set(rates.map((rate) => rate.metal_type))];

  return (
    <div className="space-y-4 rounded-xl border border-amber-200 bg-white p-4">
      <div className="flex items-center justify-between">
        <h3 className="font-bold text-slate-800">Exchange item {index + 1}</h3>
        <button
          type="button"
          onClick={() => onChange(index, null, null)}
          className="rounded-lg p-2 text-rose-600 hover:bg-rose-50"
          aria-label={`Remove exchange item ${index + 1}`}
        >
          <Trash2 size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <label className={labelClass}>
          Category*
          <select
            className={inputClass}
            value={item.category_is_other ? "__other__" : item.category}
            onChange={(event) => onCategoryChange(index, event.target.value)}
            required={!item.category_is_other}
          >
            <option value="">Choose category</option>
            {categories.map((category) => (
              <option key={category.id || category.name} value={category.name}>{category.name}</option>
            ))}
            <option value="__other__">Other</option>
          </select>
        </label>
        {item.category_is_other && (
          <label className={labelClass}>
            Other category*
            <input
              className={inputClass}
              value={item.category}
              onChange={(event) => onChange(index, "category", event.target.value)}
              maxLength={100}
              required
            />
          </label>
        )}
        <label className={labelClass}>
          Metal type*
          <select
            className={inputClass}
            value={item.metal_type}
            onChange={(event) => onMetalChange(index, event.target.value)}
            required
          >
            {metalTypes.map((metalType) => <option key={metalType} value={metalType}>{metalType}</option>)}
          </select>
        </label>
        <label className={labelClass}>
          {item.metal_type || "Gold"} purity*
          <select
            className={inputClass}
            value={item.purity}
            onChange={(event) => onChange(index, "purity", event.target.value)}
            required
            disabled={purityOptions.length === 0}
          >
            {purityOptions.length === 0
              ? <option value="">No active purity rates</option>
              : purityOptions.map((purity) => <option key={purity} value={purity}>{purity}</option>)}
          </select>
        </label>
        <label className={labelClass}>
          Weight ({rateUnit === "carat" ? "carat" : "g"})*
          <input
            className={inputClass}
            type="number"
            min="0.001"
            step="0.001"
            value={item.weight}
            onChange={(event) => onChange(index, "weight", event.target.value)}
            required
          />
        </label>
        <label className={labelClass}>
          Wastage weight ({rateUnit === "carat" ? "carat" : "g"})
          <input
            className={inputClass}
            type="number"
            min="0"
            step="0.001"
            value={item.wastage_weight}
            onChange={(event) => onChange(index, "wastage_weight", event.target.value)}
          />
        </label>
        <label className={labelClass}>
          Net weight ({rateUnit === "carat" ? "carat" : "g"})
          <input className={inputClass} value={weight > 0 ? netWeight.toFixed(3) : ""} readOnly />
        </label>
        <label className={labelClass}>
          Rate (₹ / {rateUnit})*
          <input
            className={inputClass}
            type="number"
            min="0.01"
            step="0.01"
            value={item.rate_per_unit === "" ? dailyRate || "" : item.rate_per_unit}
            onChange={(event) => onChange(index, "rate_per_unit", event.target.value)}
            required
          />
        </label>
        <label className={labelClass}>
          Exchange amount (₹)
          <input className={inputClass} value={weight > 0 && enteredRate > 0 ? amount.toFixed(2) : ""} readOnly />
        </label>
      </div>
    </div>
  );
}

export default function CreateTakeOrderBill() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { current: currentGoldRates } = useGoldRates();
  const rates = currentGoldRates?.rates || [];
  const [orderState, setOrderState] = useState({ id: null, order: null, loading: true, error: "" });
  const [retryCount, setRetryCount] = useState(0);
  const [categories, setCategories] = useState([]);
  const [categoriesError, setCategoriesError] = useState("");
  const [paymentType, setPaymentType] = useState("FULL_PAYMENT");
  const [exchanges, setExchanges] = useState([]);
  const [collectedAmountInput, setCollectedAmountInput] = useState(null);
  const [paymentMethod, setPaymentMethod] = useState("Cash");
  const [saving, setSaving] = useState(false);
  const [savedBill, setSavedBill] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    setOrderState({ id, order: null, loading: true, error: "" });
    setPaymentType("FULL_PAYMENT");
    setExchanges([]);
    setCollectedAmountInput(null);
    setPaymentMethod("Cash");
    setSavedBill(null);

    api.get(`/tack-orders/${id}`, { signal: controller.signal })
      .then(({ data }) => {
        if (!data || String(data.id) !== String(id)) {
          throw new TypeError("The server returned invalid order details.");
        }
        const order = parseOrder(data);
        setOrderState({ id, order, loading: false, error: "" });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        console.error("Failed to load take order for billing:", error);
        setOrderState({
          id,
          order: null,
          loading: false,
          error: error.response?.data?.message || error.message || "Could not load this take order."
        });
      });

    return () => controller.abort();
  }, [id, retryCount]);

  useEffect(() => {
    let active = true;
    api.get("/categories")
      .then(({ data }) => {
        if (!Array.isArray(data)) throw new TypeError("The server returned an invalid category list.");
        if (active) {
          setCategories(data.filter((category) => category.status === "Active"));
          setCategoriesError("");
        }
      })
      .catch((error) => {
        if (!active) return;
        console.error("Failed to load exchange item categories:", error);
        setCategoriesError(error.response?.data?.message || error.message || "Could not load categories.");
      });
    return () => { active = false; };
  }, []);

  const order = orderState.id === id ? orderState.order : null;
  const loading = orderState.id !== id || orderState.loading;
  const loadError = orderState.id === id ? orderState.error : "";
  const subtotal = moneyValue(order?.sub_total);
  const discount = moneyValue(order?.discount_amount);
  const originalGst = moneyValue(order?.gst_amount);
  const originalTotal = moneyValue(order?.total_amount);
  const advance = moneyValue(order?.advance_amount);
  const gstIncluded = Boolean(order?.gst_included);
  const gstRate = gstIncluded ? Math.min(100, Math.max(0, Number(order?.gst_rate) || 0)) : 0;
  const taxableSubtotal = Math.max(0, subtotal - discount);
  const exchangeCredit = useMemo(() => exchanges.reduce((sum, item) => {
    const rate = findRate(rates, item.metal_type, item.purity);
    const currentRate = Number(rate?.rate_per_unit ?? rate?.rate_per_gram) || 0;
    const enteredRate = item.rate_per_unit === "" ? currentRate : Number(item.rate_per_unit) || 0;
    const weight = Number(item.weight) || 0;
    const wastage = Number(item.wastage_weight) || 0;
    const netWeight = Math.max(0, weight - wastage);
    return sum + roundMoney(netWeight * enteredRate);
  }, 0), [exchanges, rates]);
  const exchangeSubtotal = Math.max(0, taxableSubtotal - exchangeCredit);
  const exchangeGst = gstIncluded
    ? Math.round((exchangeSubtotal * gstRate / 100 + Number.EPSILON) * 100) / 100
    : 0;
  const billGst = paymentType === "EXCHANGE_GOLD" ? exchangeGst : originalGst;
  const billTotal = paymentType === "EXCHANGE_GOLD"
    ? roundMoney(exchangeSubtotal + billGst)
    : originalTotal;
  const paidAmount = advance;
  const balanceBeforeCollection = roundMoney(Math.max(0, billTotal - paidAmount));
  const collectedAmount = collectedAmountInput == null
    ? balanceBeforeCollection
    : collectedAmountInput.trim() === "" ? 0 : Number(collectedAmountInput);
  const validCollectedAmount = Number.isFinite(collectedAmount)
    && collectedAmount >= 0
    && collectedAmount <= balanceBeforeCollection;
  const balanceDue = roundMoney(Math.max(
    0,
    balanceBeforeCollection - (validCollectedAmount ? collectedAmount : 0)
  ));
  const exchangeCreditExceedsBalance = paymentType === "EXCHANGE_GOLD"
    && (exchangeCredit <= 0 || exchangeCredit > taxableSubtotal || billTotal < advance);
  const invalidExchange = paymentType === "EXCHANGE_GOLD" && (
    exchanges.length === 0
    || exchanges.some((item) => {
      const currentRate = findRate(rates, item.metal_type, item.purity);
      const rate = item.rate_per_unit === ""
        ? Number(currentRate?.rate_per_unit ?? currentRate?.rate_per_gram)
        : Number(item.rate_per_unit);
      const weight = Number(item.weight);
      const wastage = Number(item.wastage_weight || 0);
      return !item.category.trim()
        || !Number.isFinite(weight)
        || weight <= 0
        || !Number.isFinite(wastage)
        || wastage < 0
        || wastage > weight
        || !Number.isFinite(rate)
        || rate <= 0;
    })
    || exchangeCreditExceedsBalance
  );
  const customerAddress = order?.customer
    ? [
      order.customer.address,
      [order.customer.city, order.customer.district, order.customer.state, order.customer.pincode].filter(Boolean).join(", ")
    ].filter(Boolean).join(", ")
    : "";

  const updateExchange = (index, field, value) => {
    if (field == null) {
      setExchanges((rows) => rows.filter((_, rowIndex) => rowIndex !== index));
      return;
    }
    setExchanges((rows) => rows.map((row, rowIndex) => (
      rowIndex === index ? { ...row, [field]: value } : row
    )));
  };

  const handleCategoryChange = (index, value) => {
    setExchanges((rows) => rows.map((row, rowIndex) => rowIndex === index
      ? { ...row, category_is_other: value === "__other__", category: value === "__other__" ? "" : value }
      : row));
  };

  const handleMetalChange = (index, metalType) => {
    const firstRate = rates.find((rate) => rate.metal_type === metalType);
    setExchanges((rows) => rows.map((row, rowIndex) => rowIndex === index
      ? {
        ...row,
        metal_type: metalType,
        purity: firstRate ? getPurityLabel(metalType, firstRate.purity) : "",
        rate_per_unit: ""
      }
      : row));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!order || order.order_status !== "Ready") {
      toast.error("Only a Ready take order can be billed.");
      return;
    }
    if (invalidExchange) {
      toast.error(exchangeCreditExceedsBalance
        ? "Exchange credit cannot exceed the remaining balance after the advance."
        : "Enter valid exchange details and add at least one exchange item.");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        payment_type: paymentType,
        collected_amount: collectedAmount,
        payment_method: paymentMethod,
        exchanges: paymentType === "EXCHANGE_GOLD"
          ? exchanges.map((item) => ({
            product_name: `${item.metal_type} ${item.purity} exchange item`,
            category: item.category,
            metal_type: item.metal_type,
            purity: item.purity,
            weight: Number(item.weight),
            wastage_weight: Number(item.wastage_weight || 0),
            rate_per_unit: item.rate_per_unit === ""
              ? Number(findRate(rates, item.metal_type, item.purity)?.rate_per_unit
                ?? findRate(rates, item.metal_type, item.purity)?.rate_per_gram)
              : Number(item.rate_per_unit)
          }))
          : []
      };
      const { data } = await api.post(`/tack-orders/${order.id}/bill`, payload);
      if (!data?.bill?.id || !data.bill.invoice_no) {
        throw new TypeError("The server returned an invalid bill.");
      }
      setSavedBill(data.bill);
      toast.success(data.created ? `Bill ${data.bill.invoice_no} created.` : `Bill ${data.bill.invoice_no} already exists.`);
    } catch (error) {
      console.error("Failed to create take order bill:", error);
      toast.error(error.response?.data?.message || error.message || "Could not create bill.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl space-y-4" role="status" aria-label="Loading take order">
        <div className="h-24 animate-pulse rounded-2xl bg-slate-200" />
        <div className="h-56 animate-pulse rounded-2xl bg-white" />
      </div>
    );
  }

  if (loadError || !order) {
    return (
      <section className="mx-auto max-w-3xl rounded-2xl border border-rose-200 bg-white p-6 shadow-sm" role="alert">
        <h1 className="text-lg font-black text-rose-800">Unable to create bill</h1>
        <p className="mt-2 text-sm text-slate-600">{loadError || "Take order not found."}</p>
        <div className="mt-5 flex flex-wrap gap-2">
          <button type="button" onClick={() => setRetryCount((count) => count + 1)} className="rounded-lg bg-[#00695C] px-4 py-2 text-sm font-bold text-white hover:bg-[#00574d]">
            Try again
          </button>
          <button type="button" onClick={() => navigate("/admin/tackAllOrders")} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">
            Back to orders
          </button>
        </div>
      </section>
    );
  }

  return (
    <>
    <main className="mx-auto max-w-6xl space-y-5 pb-8">
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-gradient-to-r from-[#063f36] via-[#075348] to-[#0b6b5b] px-5 py-5 text-white shadow-sm sm:px-7">
        <div className="flex items-start gap-3">
          <button type="button" onClick={() => navigate(`/admin/tackAllOrders/${order.id}`)} aria-label="Back to take order details" className="mt-0.5 rounded-lg p-2 text-white/80 transition hover:bg-white/10 hover:text-white">
            <ArrowLeft size={20} aria-hidden="true" />
          </button>
          <div>
            <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-emerald-200">Take order billing</p>
            <h1 className="mt-1 text-xl font-black tracking-tight sm:text-2xl">Create Bill</h1>
            <p className="mt-1 text-xs text-white/75">Order ID: {order.order_no || `#${order.id}`}</p>
          </div>
        </div>
        <span className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-bold">
          <CheckCircle2 size={16} aria-hidden="true" />
          {balanceDue > 0 ? "Advance applied; remainder due" : "Fully paid"}
        </span>
      </header>

      {order.order_status !== "Ready" && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm font-semibold text-amber-900" role="alert">
          This order must be marked Ready before it can be billed.
        </p>
      )}

      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="grid items-start gap-5 lg:grid-cols-2">
          <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div>
              <h2 className="font-bold text-slate-900">Customer details</h2>
              <p className="text-xs text-slate-500">Customer information saved with this take order.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={labelClass}>Customer name<input className={inputClass} value={order.customer.name || ""} readOnly /></label>
              <label className={labelClass}>Phone number<input className={inputClass} value={order.customer.phone || ""} readOnly /></label>
              <label className={labelClass}>Email address<input className={inputClass} value={order.customer.email || ""} readOnly /></label>
              <label className={labelClass}>Address<textarea className={`${inputClass} min-h-20`} value={customerAddress} rows="2" readOnly /></label>
            </div>
          </section>

          <section className="space-y-4 rounded-xl border border-emerald-100 bg-emerald-50/60 p-5 shadow-sm">
            <div>
              <h2 className="font-bold text-slate-900">Take order summary</h2>
              <p className="text-sm text-slate-700">Saved product prices are used for this bill.</p>
            </div>
            <dl className="space-y-2 border-t border-emerald-100 pt-3 text-sm">
              <div className="flex justify-between gap-3"><dt>Subtotal</dt><dd className="font-semibold">{currency(subtotal)}</dd></div>
              <div className="flex justify-between gap-3"><dt>Discount</dt><dd className="font-semibold">{currency(discount)}</dd></div>
              <div className="flex justify-between gap-3">
                <dt>Advance paid</dt>
                <dd className="font-semibold">{currency(advance)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt>GST</dt>
                <dd className="font-semibold">{gstIncluded ? `${gstRate}% Included` : "Not included"}</dd>
              </div>
              {paymentType === "EXCHANGE_GOLD" && (
                <div className="flex justify-between gap-3 text-emerald-800"><dt>Exchange credit</dt><dd className="font-semibold">−{currency(exchangeCredit)}</dd></div>
              )}
              <div className="flex justify-between gap-3 border-t border-emerald-100 pt-2 font-bold">
                <dt>Payment Status</dt>
                <dd className={balanceDue > 0 ? "text-amber-700" : "text-emerald-700"}>
                  {balanceDue > 0 ? "Partially Paid" : "Full Paid"}
                </dd>
              </div>
              <div className="flex justify-between gap-3 font-bold">
                <dt>Due Amount</dt>
                <dd className={balanceDue > 0 ? "text-rose-700" : "text-emerald-700"}>{currency(balanceDue)}</dd>
              </div>
            </dl>
          </section>
        </div>

        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div>
            <h2 className="font-bold text-slate-900">Products in bill</h2>
            <p className="text-xs text-slate-500">Read-only products from the saved take order.</p>
          </div>
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full min-w-[720px] border-collapse text-left text-sm">
              <thead className="bg-[#07564B] text-xs uppercase tracking-wide text-white">
                <tr>
                  <th className="w-16 px-4 py-4"><span className="sr-only">Image</span></th>
                  <th className="px-4 py-4">Product</th>
                  <th className="text-right px-4 py-4">Quantity</th>
                  <th className="px-4 py-4">Category</th>
                  <th className="px-4 py-4">Purity</th>
                  <th className="text-right px-4 py-4">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {order.items.map((item, index) => {
                  const imageUrl = getProductImageUrl({ images: item.image ? [item.image] : [] });
                  return (
                    <tr key={`${item.product_id || item.product_name}-${index}`}>
                      <td className="px-4 py-4">
                        <div className="relative flex h-14 w-14 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50 text-lg font-black text-slate-400">
                          {(item.product_name || "P").charAt(0)}
                          {imageUrl && (
                            <img
                              src={imageUrl}
                              alt={item.product_name || "Product"}
                              loading="lazy"
                              onError={(event) => { event.currentTarget.style.display = "none"; }}
                              className="absolute inset-0 h-full w-full object-cover"
                            />
                          )}
                        </div>
                      </td>
                      <td className="font-medium text-slate-800 px-4 py-4">{item.product_name}</td>
                      <td className="text-right px-4 py-4">{Number(item.quantity) || 1}</td>
                      <td className="px-4 py-4">{item.category || "—"}</td>
                      <td className="px-4 py-4">{item.purity || "—"}</td>
                      <td className="text-right font-semibold px-4 py-4">{currency(item.total_price)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div>
            <h2 className="font-bold text-slate-900">Payment method</h2>
            <p className="text-xs text-slate-500">Choose how this invoice is settled. The order advance is included in the summary.</p>
          </div>
          <div className="flex flex-wrap gap-3">
            {[["FULL_PAYMENT", "No Exchange"], ["EXCHANGE_GOLD", "Exchange Gold"]].map(([value, label]) => (
              <label key={value} className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-4 py-3 text-sm font-semibold ${paymentType === value ? "border-[#008577] bg-emerald-50 text-[#00695C]" : "border-slate-200 bg-white text-slate-600"}`}>
                <input type="radio" name="take_order_payment_type" value={value} checked={paymentType === value} onChange={() => setPaymentType(value)} className="accent-[#008577]" />
                {label}
              </label>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={labelClass}>
              Amount collected now (₹)
              <input
                className={inputClass}
                type="number"
                min="0"
                max={balanceBeforeCollection}
                step="0.01"
                value={collectedAmountInput ?? balanceBeforeCollection.toFixed(2)}
                onChange={(event) => setCollectedAmountInput(event.target.value)}
                aria-label="Amount collected now"
                aria-invalid={!validCollectedAmount}
              />
            </label>
            <label className={labelClass}>
              Payment method
              <select
                className={inputClass}
                value={paymentMethod}
                onChange={(event) => setPaymentMethod(event.target.value)}
                aria-label="Payment method for amount collected now"
              >
                {["Cash", "UPI", "Card", "Bank Transfer", "Cheque", "Other"].map((method) => (
                  <option key={method} value={method}>{method}</option>
                ))}
              </select>
            </label>
          </div>
          <p className="text-xs text-slate-500">Prefilled with the remaining balance; enter the actual amount received (0 if none).</p>
          {!validCollectedAmount && (
            <p className="text-xs font-semibold text-rose-700" role="alert">
              Collected amount cannot exceed the remaining balance of {currency(balanceBeforeCollection)}.
            </p>
          )}
          {paymentType === "EXCHANGE_GOLD" && (
            <div className="space-y-4 rounded-xl border border-amber-200 bg-amber-50/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-slate-800">Exchange gold items</h3>
                  <p className="text-xs text-slate-500">Credit is calculated from net weight and the selected daily rate.</p>
                </div>
                <button type="button" onClick={() => setExchanges((rows) => [...rows, { ...EMPTY_EXCHANGE }])} className="inline-flex items-center gap-2 rounded-lg border border-amber-300 px-3 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100">
                  <Plus size={15} aria-hidden="true" /> Add exchange item
                </button>
              </div>
              {categoriesError && <p className="text-xs text-rose-700" role="alert">Category list unavailable: {categoriesError}. You can enter a custom category.</p>}
              {exchanges.map((item, index) => (
                <ExchangeFields
                  key={`exchange-${index}`}
                  item={item}
                  index={index}
                  categories={categories}
                  rates={rates}
                  onChange={updateExchange}
                  onCategoryChange={handleCategoryChange}
                  onMetalChange={handleMetalChange}
                />
              ))}
              {exchangeCreditExceedsBalance && exchanges.length > 0 && (
                <p className="text-sm font-semibold text-rose-700" role="alert">
                  Exchange credit must be greater than zero and cannot exceed the remaining balance after the advance.
                </p>
              )}
            </div>
          )}
        </section>

        <section className="w-full space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="font-bold text-slate-900">Bill summary</h2>
          <div className="flex justify-between text-sm text-slate-600"><span>Subtotal</span><span>{currency(subtotal)}</span></div>
          {discount > 0 && <div className="flex justify-between text-sm text-slate-600"><span>Discount</span><span>−{currency(discount)}</span></div>}
          {paymentType === "EXCHANGE_GOLD" && <div className="flex justify-between text-sm text-emerald-700"><span>Exchange credit</span><span>−{currency(exchangeCredit)}</span></div>}
          <div className="flex justify-between text-sm text-slate-600">
            <span>GST {gstIncluded ? `(${gstRate}% included)` : "(not included)"}</span>
            <span>{currency(billGst)}</span>
          </div>
          <div className="flex justify-between border-t border-slate-100 pt-3 text-base font-extrabold text-slate-900"><span>Total bill</span><span>{currency(billTotal)}</span></div>
          <div className="flex justify-between text-sm font-semibold text-emerald-700">
            <span>Paid (advance)</span>
            <span>{currency(paidAmount)}</span>
          </div>
          <div className="flex justify-between text-sm font-semibold text-emerald-700">
            <span>Collected now</span>
            <span>{currency(validCollectedAmount ? collectedAmount : 0)}</span>
          </div>
          <div className="flex justify-between text-base font-extrabold text-slate-900">
            <span>Payment Status</span>
            <span className={balanceDue > 0 ? "text-amber-700" : "text-emerald-700"}>
              {balanceDue > 0 ? "Partially Paid" : "Full Paid"}
            </span>
          </div>
          <div className="flex justify-between text-base font-extrabold text-slate-900">
            <span>Due Amount</span>
            <span className={balanceDue > 0 ? "text-rose-700" : "text-emerald-700"}>{currency(balanceDue)}</span>
          </div>
        </section>
        </div>

        <footer className="flex justify-end gap-3">
          <button type="button" onClick={() => navigate(`/admin/tackAllOrders/${order.id}`)} className="rounded-lg border border-slate-300 px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50">
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || order.order_status !== "Ready" || invalidExchange || !validCollectedAmount}
            className="inline-flex items-center gap-2 rounded-lg bg-[#00695C] px-5 py-3 text-sm font-bold text-white hover:bg-[#008577] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <CheckCircle2 size={16} aria-hidden="true" /> {saving ? "Creating bill..." : "Create Bill"}
          </button>
        </footer>
      </form>
    </main>
    {savedBill && (
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-md">
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="created-bill-title"
          className="w-full max-w-3xl space-y-5 rounded-2xl border border-emerald-200 bg-white p-6 shadow-2xl sm:p-8"
        >
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 shrink-0 text-emerald-700" aria-hidden="true" />
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">Bill created</p>
              <h2 id="created-bill-title" className="mt-1 text-xl font-black text-slate-900">{savedBill.invoice_no}</h2>
              {savedBill.tack_order_no && <p className="mt-1 text-sm font-semibold text-emerald-700">Take Order No: {savedBill.tack_order_no}</p>}
              <p className="mt-2 text-sm text-slate-600">The take order is now marked as billed.</p>
            </div>
          </div>
          <dl className="grid gap-3 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-4">
            <div><dt className="text-slate-500">Total</dt><dd className="mt-1 font-bold">{currency(savedBill.total_amount)}</dd></div>
            <div><dt className="text-slate-500">Amount paid</dt><dd className="mt-1 font-bold">{currency(savedBill.paid_amount)}</dd></div>
            <div><dt className="text-slate-500">Payment Status</dt><dd className={`mt-1 font-bold ${Number(savedBill.balance_due) > 0 ? "text-amber-700" : "text-emerald-700"}`}>{Number(savedBill.balance_due) > 0 ? "Partially Paid" : "Full Paid"}</dd></div>
            <div><dt className="text-slate-500">Due Amount</dt><dd className={`mt-1 font-bold ${Number(savedBill.balance_due) > 0 ? "text-rose-700" : "text-emerald-700"}`}>{currency(savedBill.balance_due)}</dd></div>
          </dl>
          <div className="flex justify-end">
            <button type="button" onClick={() => navigate("/admin/tackAllOrders")} className="rounded-lg bg-[#00695C] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#008577]">
              Back to Take Orders
            </button>
          </div>
        </section>
      </div>
    )}
    </>
  );
}
