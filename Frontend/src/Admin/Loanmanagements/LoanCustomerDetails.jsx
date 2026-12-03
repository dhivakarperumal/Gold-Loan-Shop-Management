import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { FiArrowLeft, FiCalendar, FiCheckCircle, FiClock, FiDollarSign, FiDownload, FiEdit2, FiLayers, FiMapPin, FiUser } from "react-icons/fi";
import { toast } from "react-hot-toast";
import api, { getPrivateFile } from "../../api";
import { formatCurrency } from "../../utils/currency";
import StatCardGrid from "../Components/StatCardGrid";
import { getLoanCustomerSummary } from "./loanCustomerSummary";

const DOCUMENT_TYPE_LABELS = {
  aadhaar: "Aadhaar Card",
  pan: "PAN Card",
  voter_id: "Voter ID Card",
  driving_license: "Driving Licence",
  passport: "Passport",
  ration_card: "Ration Card",
  other: "Other Government-Issued ID"
};

function formatDate(value, includeTime = false) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? "—"
    : date.toLocaleString("en-IN", includeTime ? undefined : { dateStyle: "medium" });
}

function getResponseRecords(response, label) {
  const records = Array.isArray(response.data) ? response.data : response.data?.data;
  if (!Array.isArray(records)) throw new Error(`The server returned invalid ${label}.`);
  return records;
}

function phoneDigits(value) {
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

function Detail({ label, value }) {
  return (
    <div className="rounded-lg border border-slate-100 bg-white p-3">
      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 break-words whitespace-pre-wrap text-sm font-semibold text-slate-800">{value || "—"}</p>
    </div>
  );
}

export default function LoanCustomerDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [customer, setCustomer] = useState(null);
  const [documents, setDocuments] = useState([]);
  const [loans, setLoans] = useState([]);
  const [billingOrders, setBillingOrders] = useState([]);
  const [takeOrders, setTakeOrders] = useState([]);
  const [photoUrl, setPhotoUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [openingDocument, setOpeningDocument] = useState("");
  const [billingOrdersLoading, setBillingOrdersLoading] = useState(true);
  const [takeOrdersLoading, setTakeOrdersLoading] = useState(true);
  const [billingOrdersError, setBillingOrdersError] = useState("");
  const [takeOrdersError, setTakeOrdersError] = useState("");
  const [activeTab, setActiveTab] = useState("personal");

  useEffect(() => {
    let active = true;
    Promise.all([
      api.get(`/loan-customers/${id}`),
      api.get(`/loan-customers/${id}/documents`),
      api.get(`/customers/${id}/loans`)
    ])
      .then(([customerResponse, documentsResponse, loansResponse]) => {
        if (!Array.isArray(documentsResponse.data) || !Array.isArray(loansResponse.data)) {
          throw new Error("The server returned invalid customer documents or loan history.");
        }
        if (!active) return;
        setCustomer(customerResponse.data);
        setDocuments(documentsResponse.data);
        setLoans(loansResponse.data);
      })
      .catch((error) => {
        console.error("Failed to load customer details page:", error);
        if (active) toast.error(error.response?.data?.message || error.message || "Could not load customer details.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id]);

  useEffect(() => {
    let active = true;
    api.get("/billings")
      .then((response) => {
        const records = getResponseRecords(response, "billing orders");
        if (active) setBillingOrders(records);
      })
      .catch((error) => {
        console.error("Failed to load customer billing orders:", error);
        if (active) setBillingOrdersError(error.response?.data?.message || error.message || "Could not load billing orders.");
      })
      .finally(() => { if (active) setBillingOrdersLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    api.get("/tack-orders")
      .then((response) => {
        const records = getResponseRecords(response, "take orders");
        if (active) setTakeOrders(records);
      })
      .catch((error) => {
        console.error("Failed to load customer take orders:", error);
        if (active) setTakeOrdersError(error.response?.data?.message || error.message || "Could not load take orders.");
      })
      .finally(() => { if (active) setTakeOrdersLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!customer?.photo_url) {
      setPhotoUrl("");
      return undefined;
    }
    let active = true;
    let objectUrl = "";
    getPrivateFile(customer.photo_url, { responseType: "blob" })
      .then(({ data }) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(data);
        setPhotoUrl(objectUrl);
      })
      .catch((error) => {
        console.error("Failed to load customer profile photo:", error);
        if (active) toast.error(error.response?.data?.message || "Could not load customer photo.");
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [customer?.photo_url]);

  const openDocument = async (document) => {
    setOpeningDocument(String(document.id));
    try {
      const { data } = await getPrivateFile(document.file_ref, { responseType: "blob" });
      const objectUrl = URL.createObjectURL(data);
      const opened = window.open(objectUrl, "_blank", "noopener,noreferrer");
      if (!opened) {
        URL.revokeObjectURL(objectUrl);
        toast.error("Allow pop-ups to open this document.");
        return;
      }
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    } catch (error) {
      console.error("Failed to open customer KYC document:", error);
      toast.error(error.response?.data?.message || "Could not open this document.");
    } finally {
      setOpeningDocument("");
    }
  };

  if (loading) {
    return <main className="p-6 text-sm text-slate-500">Loading customer details...</main>;
  }

  if (!customer) {
    return (
      <main className="space-y-4 p-4 sm:p-6">
        <Link to="/admin/loans/customermanagement" className="inline-flex items-center gap-2 text-sm font-semibold text-[#008577]"><FiArrowLeft /> Customer Management</Link>
        <p className="rounded-xl bg-white p-6 text-sm text-slate-600 shadow-sm">Customer not found or could not be loaded.</p>
      </main>
    );
  }

  const address = [customer.address, customer.city, customer.district, customer.state, customer.pincode].filter(Boolean).join(", ");
  const activeLoans = loans.filter((loan) => loan.loan_status === "Active");
  const loanSummary = getLoanCustomerSummary(loans);
  const customerPhone = phoneDigits(customer.mobile);
  const billingOrdersForCustomer = billingOrders.filter((bill) => {
    if (bill.tack_order_id != null) return false;
    if (customer.user_id != null && String(bill.user_id) === String(customer.user_id)) return true;
    return bill.user_id == null
      && Boolean(customerPhone)
      && getBillingCustomers(bill.customers).some((billingCustomer) => (
        phoneDigits(billingCustomer?.phone) === customerPhone
      ));
  });
  const takeOrdersForCustomer = takeOrders.filter((order) => (
    String(order.customer_id) === String(customer.id)
    || (order.customer_id == null && customerPhone && phoneDigits(order.customer?.phone) === customerPhone)
  ));
  const summaryCards = [
    {
      id: "total_loan_amount",
      label: "Total Loan Amount",
      value: formatCurrency(loanSummary.totalLoanCents / 100),
      trend: "Loan portfolio",
      sub: `${loans.length} total loan${loans.length === 1 ? "" : "s"}`,
      icon: <FiLayers />,
      iconStyle: { backgroundColor: "#006D50", color: "#FFFFFF" },
      cardStyle: { backgroundColor: "#123B32", borderColor: "#2C6A55" },
      trendColor: "#86EFAC",
      pulse: true,
      chartColor: "#6EE7B7",
      actionLabel: "View loan history",
      onAction: () => setActiveTab("loans")
    },
    {
      id: "total_amount_paid",
      label: "Total Amount Paid",
      value: formatCurrency(loanSummary.amountPaidCents / 100),
      trend: "Recorded repayments",
      sub: "Payments collected",
      icon: <FiDollarSign />,
      iconStyle: { background: "linear-gradient(145deg, #F7C84B, #B87500)", color: "#FFFFFF" },
      cardStyle: { backgroundColor: "#3D3019", borderColor: "#8B6D2E" },
      trendColor: "#86EFAC",
      pulse: false,
      chartColor: "#FCD36B",
      actionLabel: "View loan history",
      onAction: () => setActiveTab("loans")
    },
    {
      id: "pending_amount",
      label: "Pending Amount",
      value: formatCurrency(loanSummary.pendingAmountCents / 100),
      trend: "Outstanding balance",
      sub: "Principal remaining",
      icon: <FiClock />,
      iconStyle: { backgroundColor: "#006D50", color: "#FFFFFF" },
      cardStyle: { backgroundColor: "#14324A", borderColor: "#35719A" },
      trendColor: "#FCD34D",
      pulse: false,
      chartColor: "#7DD3FC",
      actionLabel: "View loan history",
      onAction: () => setActiveTab("loans")
    },
    {
      id: "completed_loans",
      label: "Completed Loans",
      value: loanSummary.completedLoans.toLocaleString("en-IN"),
      trend: "Closed & released",
      sub: "Gold released",
      icon: <FiCheckCircle />,
      iconStyle: { backgroundColor: "#0F766E", color: "#FFFFFF" },
      cardStyle: { backgroundColor: "#472923", borderColor: "#98445D" },
      trendColor: "#5EEAD4",
      pulse: false,
      chartColor: "#FDAE9A",
      actionLabel: "View loan history",
      onAction: () => setActiveTab("loans")
    }
  ];

  return (
    <main className="space-y-5 p-4 sm:p-6">
      <header className="relative isolate overflow-hidden rounded-3xl bg-gradient-to-br from-[#064A41] via-[#056458] to-[#087568] px-5 py-7 text-white shadow-lg shadow-emerald-950/10 sm:px-8 sm:py-8">
        <div className="pointer-events-none absolute -right-12 -top-24 -z-10 h-64 w-64 rounded-full border-[30px] border-white/5" />
        <div className="pointer-events-none absolute inset-y-0 right-0 -z-10 w-1/2 bg-gradient-to-l from-white/[0.06] to-transparent" />
        <Link to="/admin/loans/customermanagement" className="relative mb-5 inline-flex min-h-9 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white/90 transition hover:border-white/35 hover:bg-white/15">
          <FiArrowLeft /> Back to Customer Management
        </Link>
        <div className="relative flex flex-col items-start justify-between gap-5 sm:flex-row sm:items-center">
          <div className="flex min-w-0 items-center gap-4">
            {photoUrl ? (
              <img src={photoUrl} alt={`${customer.full_name} profile`} className="h-16 w-16 shrink-0 rounded-full border-2 border-white/30 object-cover sm:h-20 sm:w-20" />
            ) : (
              <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border-2 border-white/20 bg-white/10 text-2xl font-bold text-white sm:h-20 sm:w-20">
                {customer.full_name?.trim().charAt(0).toUpperCase() || <FiUser />}
              </span>
            )}
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-200">Loan Customer</p>
              <h1 className="mt-1 break-words text-2xl font-extrabold tracking-tight sm:text-3xl">{customer.full_name}</h1>
              <p className="mt-2 text-sm leading-relaxed text-white/75">Customer Code: {customer.customer_code || "—"} · Customer ID: {customer.id}</p>
              <span className={`mt-3 inline-flex rounded-full border border-white/15 px-3 py-1 text-xs font-bold ${customer.kyc_status === "Verified" ? "bg-emerald-300/15 text-emerald-100" : customer.kyc_status === "Rejected" ? "bg-rose-300/15 text-rose-100" : "bg-amber-300/15 text-amber-100"}`}>
                KYC {customer.kyc_status}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => navigate("/admin/loans/customermanagement", { state: { editCustomerId: customer.id } })}
            className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-white/20 focus:outline-none focus:ring-4 focus:ring-white/20"
          >
            <FiEdit2 /> Edit Customer
          </button>
        </div>
      </header>

      <section aria-label="Loan summary">
        <StatCardGrid
          gridClassName="grid grid-cols-1 gap-x-2 gap-y-3 sm:grid-cols-2 xl:grid-cols-4"
          cards={summaryCards}
        />
      </section>

      <div className="grid items-start gap-4 lg:grid-cols-[230px_minmax(0,1fr)]">
        <nav aria-label="Customer detail sections" className="flex gap-2 overflow-x-auto rounded-xl border border-slate-100 bg-white p-2 shadow-sm lg:flex-col">
          {[
            ["personal", "Personal & Contact"],
            ["guarantor", "Guarantor / Surety"],
            ["documents", `KYC Documents (${documents.length})`],
            ["loans", `Loan History (${loans.length})`],
            ["billing", `Billing Orders (${billingOrdersForCustomer.length})`],
            ["take-orders", `Take Orders (${takeOrdersForCustomer.length})`]
          ].map(([tab, label]) => (
            <button
              key={tab}
              type="button"
              aria-current={activeTab === tab ? "page" : undefined}
              aria-controls="customer-detail-content"
              onClick={() => setActiveTab(tab)}
              className={`shrink-0 rounded-lg px-3 py-3 text-left text-sm font-semibold transition lg:w-full ${
                activeTab === tab
                  ? "bg-[#003B3B] text-white shadow-sm"
                  : "text-slate-600 hover:bg-emerald-50 hover:text-[#003B3B]"
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        <div id="customer-detail-content" className="min-w-0">
          {activeTab === "personal" && (
            <section className="rounded-xl border border-slate-100 bg-slate-50/70 p-4 sm:p-5">
              <h2 className="mb-3 flex items-center gap-2 text-base font-bold text-[#003B3B]"><FiUser /> Personal & Contact Details</h2>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                <Detail label="Full Name" value={customer.full_name} />
                <Detail label="Customer Type" value={customer.customer_type} />
                <Detail label="Primary Mobile" value={customer.mobile} />
                <Detail label="Alternate Mobile" value={customer.alternate_mobile} />
                <Detail label="Email" value={customer.email} />
                <Detail label="Date of Birth" value={formatDate(customer.date_of_birth)} />
                <Detail label="Gender" value={customer.gender} />
                <Detail label="Occupation" value={customer.occupation} />
                <Detail label="KYC Status" value={customer.kyc_status} />
                <div className="sm:col-span-2 xl:col-span-3">
                  <Detail label="Residential Address" value={address || "Address not provided"} />
                </div>
                <div className="sm:col-span-2 xl:col-span-3">
                  <Detail label="Internal Notes" value={customer.notes} />
                </div>
                <Detail label="Customer Since" value={formatDate(customer.created_at, true)} />
                <Detail label="Last Updated" value={formatDate(customer.updated_at, true)} />
              </div>
            </section>
          )}

          {activeTab === "guarantor" && (
            <section className="rounded-xl border border-slate-100 bg-slate-50/70 p-4 sm:p-5">
              <h2 className="mb-3 text-base font-bold text-[#003B3B]">Guarantor / Surety Details</h2>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                <Detail label="Guarantor Name" value={customer.guarantor_name} />
                <Detail label="Guarantor Mobile" value={customer.guarantor_mobile} />
                <Detail label="Relationship to Customer" value={customer.guarantor_relationship} />
                <div className="sm:col-span-2 xl:col-span-3">
                  <Detail label="Guarantor Address" value={customer.guarantor_address} />
                </div>
              </div>
            </section>
          )}

          {activeTab === "documents" && (
            <section className="rounded-xl border border-slate-100 bg-slate-50/70 p-4 sm:p-5">
              <h2 className="mb-3 text-base font-bold text-[#003B3B]">KYC Documents ({documents.length})</h2>
              {documents.length === 0 ? (
                <p className="rounded-lg bg-white p-4 text-sm text-slate-500">No KYC documents uploaded.</p>
              ) : (
                <div className="grid gap-3 xl:grid-cols-2">
                  {documents.map((document) => (
                    <article key={document.id} className="flex items-center justify-between gap-3 rounded-lg border border-slate-100 bg-white p-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-800">
                          {DOCUMENT_TYPE_LABELS[document.document_type] || document.document_type} · {document.document_side || "front"}
                        </p>
                        <p className="mt-1 truncate text-xs text-slate-500">{document.original_name}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => openDocument(document)}
                        disabled={openingDocument === String(document.id)}
                        className="inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-[#008577] hover:bg-emerald-50 disabled:opacity-50"
                      >
                        <FiDownload /> {openingDocument === String(document.id) ? "Opening..." : "Open"}
                      </button>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {activeTab === "loans" && (
            <section className="rounded-xl border border-slate-100 bg-slate-50/70 p-4 sm:p-5">
              <h2 className="mb-3 flex items-center gap-2 text-base font-bold text-[#003B3B]"><FiMapPin /> Loan History</h2>
              <p className="mb-3 text-xs text-slate-500">{activeLoans.length} active loan{activeLoans.length === 1 ? "" : "s"} · {loans.length} total</p>
              {loans.length === 0 ? (
                <p className="rounded-lg bg-white p-4 text-sm text-slate-500">No loans found for this customer.</p>
              ) : (
                <div className="overflow-x-auto rounded-lg bg-white">
                  <table className="w-full min-w-[650px] border-separate border-spacing-0 text-left">
                    <thead><tr className="bg-[#003B3B] text-xs font-bold uppercase text-white">
                      {["Loan Number", "Pledge Number", "Principal", "Maturity", "Status"].map((heading) => <th key={heading} className="px-4 py-4">{heading}</th>)}
                    </tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {loans.map((loan) => (
                        <tr key={loan.id} className="text-sm">
                          <td className="font-semibold text-[#008577] px-4 py-4">{loan.loan_number}</td>
                          <td className="px-4 py-4">{loan.gold_pledge_number}</td>
                          <td className="px-4 py-4">{formatCurrency(loan.principal_amount)}</td>
                          <td className="px-4 py-4"><span className="inline-flex items-center gap-1"><FiCalendar /> {formatDate(loan.maturity_date)}</span></td>
                          <td className="px-4 py-4">{loan.loan_status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {activeTab === "billing" && (
            <section className="rounded-xl border border-slate-100 bg-slate-50/70 p-4 sm:p-5">
              <h2 className="mb-3 text-base font-bold text-[#003B3B]">Billing Orders ({billingOrdersForCustomer.length})</h2>
              {billingOrdersLoading ? (
                <p className="rounded-lg bg-white p-4 text-sm text-slate-500">Loading billing orders...</p>
              ) : billingOrdersError ? (
                <p role="alert" className="rounded-lg bg-rose-50 p-4 text-sm text-rose-700">{billingOrdersError}</p>
              ) : billingOrdersForCustomer.length === 0 ? (
                <p className="rounded-lg bg-white p-4 text-sm text-slate-500">No billing orders found for this customer.</p>
              ) : (
                <div className="overflow-x-auto rounded-lg bg-white">
                  <table className="w-full min-w-[650px] border-separate border-spacing-0 text-left">
                    <thead><tr className="bg-[#003B3B] text-xs font-bold uppercase text-white">
                      {["Invoice No", "Date", "Total", "Payment Status", "Action"].map((heading) => <th key={heading} className="px-4 py-4">{heading}</th>)}
                    </tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {billingOrdersForCustomer.map((bill) => (
                        <tr key={bill.id} className="text-sm">
                          <td className="font-semibold text-[#008577] px-4 py-4">{bill.invoice_no || `BILL-${bill.id}`}</td>
                          <td className="px-4 py-4">{formatDate(bill.created_at, true)}</td>
                          <td className="font-semibold px-4 py-4">{formatCurrency(bill.total_amount || 0)}</td>
                          <td className="px-4 py-4">
                            {Number(bill.balance_due) <= 0 ? "Paid" : Number(bill.paid_amount) > 0 ? "Partially Paid" : "Unpaid"}
                          </td>
                          <td className="px-4 py-4">
                            <button type="button" onClick={() => navigate(`/admin/billings?billId=${encodeURIComponent(bill.id)}`)} className="font-semibold text-[#008577] hover:underline">
                              View
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {activeTab === "take-orders" && (
            <section className="rounded-xl border border-slate-100 bg-slate-50/70 p-4 sm:p-5">
              <h2 className="mb-3 text-base font-bold text-[#003B3B]">Take Orders ({takeOrdersForCustomer.length})</h2>
              {takeOrdersLoading ? (
                <p className="rounded-lg bg-white p-4 text-sm text-slate-500">Loading take orders...</p>
              ) : takeOrdersError ? (
                <p role="alert" className="rounded-lg bg-rose-50 p-4 text-sm text-rose-700">{takeOrdersError}</p>
              ) : takeOrdersForCustomer.length === 0 ? (
                <p className="rounded-lg bg-white p-4 text-sm text-slate-500">No take orders found for this customer.</p>
              ) : (
                <div className="overflow-x-auto rounded-lg bg-white">
                  <table className="w-full min-w-[750px] border-separate border-spacing-0 text-left">
                    <thead><tr className="bg-[#003B3B] text-xs font-bold uppercase text-white">
                      {["Order ID", "Date", "Total", "Paid", "Due", "Status", "Action"].map((heading) => <th key={heading} className="px-4 py-4">{heading}</th>)}
                    </tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {takeOrdersForCustomer.map((order) => (
                        <tr key={order.id} className="text-sm">
                          <td className="font-semibold text-[#008577] px-4 py-4">{order.order_no}</td>
                          <td className="px-4 py-4">{formatDate(order.created_at, true)}</td>
                          <td className="font-semibold px-4 py-4">{formatCurrency(order.total_amount || 0)}</td>
                          <td className="px-4 py-4">{formatCurrency(order.paid_amount ?? order.advance_amount ?? 0)}</td>
                          <td className="px-4 py-4">{formatCurrency(order.balance_due ?? 0)}</td>
                          <td className="px-4 py-4">{order.order_status || "Order Placed"}</td>
                          <td className="px-4 py-4">
                            <button type="button" onClick={() => navigate(`/admin/tackAllOrders/${order.id}`)} className="font-semibold text-[#008577] hover:underline">
                              View
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
