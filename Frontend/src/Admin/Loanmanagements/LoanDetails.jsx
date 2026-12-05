import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { FiArrowLeft, FiCalendar, FiPrinter, FiUser } from "react-icons/fi";
import { toast } from "react-hot-toast";
import api, { getPrivateFile } from "../../api";
import { printLoanAgreement } from "./loanPrint";
import { formatCurrency as money } from "../../utils/currency";

const rateText = (value) => {
  if (value == null || value === "") return "—";
  const rate = Number(value);
  return Number.isFinite(rate) ? rate.toFixed(2) : "—";
};
const dateText = (value) => value ? new Date(value).toLocaleDateString("en-IN") : "—";
const DETAIL_TABS = [
  { id: "loan", label: "Loan & Jewellery" },
  { id: "customer", label: "Customer" },
  { id: "terms", label: "Contract Terms" }
];

function Detail({ label, value }) {
  return <div className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 break-words text-sm font-semibold text-slate-800">{value || "—"}</p></div>;
}

export default function LoanDetails() {
  const { id } = useParams();
  const [loan, setLoan] = useState(null);
  const [loading, setLoading] = useState(true);
  const [goldImage, setGoldImage] = useState(null);
  const [activeTab, setActiveTab] = useState("loan");
  const tabRefs = useRef([]);

  useEffect(() => {
    let active = true;
    api.get(`/loans/${id}`)
      .then(({ data }) => { if (active) setLoan(data); })
      .catch((error) => {
        console.error("Failed to load loan details:", error);
        if (active) toast.error(error.response?.data?.message || "Could not load loan details.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id]);

  useEffect(() => {
    if (!loan?.gold_image_url) return undefined;
    let active = true;
    let objectUrl = "";
    getPrivateFile(loan.gold_image_url, { responseType: "blob" })
      .then(({ data }) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(data);
        setGoldImage({ reference: loan.gold_image_url, url: objectUrl });
      })
      .catch((error) => {
        console.error("Failed to load pledged gold image:", error);
        if (active) toast.error(error.response?.data?.message || "Could not load the gold image.");
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [loan?.gold_image_url]);

  const goldImageUrl = goldImage && goldImage.reference === loan?.gold_image_url ? goldImage.url : "";

  if (loading) return <main className="p-6 text-sm text-slate-500">Loading loan details...</main>;
  if (!loan) return <main className="p-6"><p className="text-slate-600">Loan not found.</p><Link to="/admin/loans/allloans" className="mt-3 inline-block text-sm font-semibold text-[#008577]">Back to all loans</Link></main>;

  const isAwaitingGoldRelease = loan.release_status === "Pending Release"
    && Number(loan.outstanding_principal ?? loan.principal_amount) === 0;
  const displayLoanStatus = loan.release_status === "Released"
    ? "Completed · Gold Released"
    : loan.release_status === "Released with Balance"
      ? "Active · Gold Released · Balance Due"
    : isAwaitingGoldRelease
      ? "Paid · Awaiting Gold Release"
      : loan.loan_status;
  const handleTabKeyDown = (event, index) => {
    let nextIndex = index;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % DETAIL_TABS.length;
    else if (event.key === "ArrowLeft") nextIndex = (index - 1 + DETAIL_TABS.length) % DETAIL_TABS.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = DETAIL_TABS.length - 1;
    else return;
    event.preventDefault();
    setActiveTab(DETAIL_TABS[nextIndex].id);
    tabRefs.current[nextIndex]?.focus();
  };

  return (
    <main className="space-y-5 p-4 sm:p-6">
      <header className="relative isolate overflow-hidden rounded-3xl bg-gradient-to-br from-[#064A41] via-[#056458] to-[#087568] px-5 py-7 text-white shadow-lg shadow-emerald-950/10 sm:px-8 sm:py-8">
        <div className="pointer-events-none absolute -right-12 -top-24 -z-10 h-64 w-64 rounded-full border-[30px] border-white/5" />
        <div className="pointer-events-none absolute inset-y-0 right-0 -z-10 w-1/2 bg-gradient-to-l from-white/[0.06] to-transparent" />
        <Link to="/admin/loans/allloans" className="relative mb-5 inline-flex min-h-9 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white/90 transition hover:border-white/35 hover:bg-white/15">
          <FiArrowLeft /> Back to All Loans
        </Link>
        <div className="relative flex flex-col items-start justify-between gap-5 sm:flex-row sm:items-center">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-200">Loan Management</p>
            <h1 className="mt-1 break-words text-2xl font-extrabold tracking-tight sm:text-3xl">{loan.loan_number}</h1>
            <p className="mt-2 text-sm leading-relaxed text-white/75">
              {loan.customer_name || "Customer"} · Created {dateText(loan.created_at)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex min-h-10 items-center rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-sm font-bold text-white/90">{displayLoanStatus}</span>
            <button type="button" onClick={() => printLoanAgreement(loan.id)} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-white/20 focus:outline-none focus:ring-4 focus:ring-white/20">
              <FiPrinter /> Print / Download PDF
            </button>
          </div>
        </div>
      </header>

      <div className="grid gap-4 md:grid-cols-[220px_minmax(0,1fr)] md:items-start">
      <nav aria-label="Loan detail sections" role="tablist" className="flex gap-1 overflow-x-auto rounded-xl border border-emerald-100 bg-white p-1.5 shadow-sm md:flex-col md:overflow-visible">
        {DETAIL_TABS.map((tab, index) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(element) => { tabRefs.current[index] = element; }}
              id={`loan-detail-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`loan-detail-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              className={`shrink-0 rounded-lg px-4 py-3 text-left text-sm font-semibold transition md:w-full ${
                selected
                  ? "bg-[#003B3B] text-white shadow-sm"
                  : "text-slate-600 hover:bg-emerald-50 hover:text-[#003B3B]"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      <div className="min-w-0 space-y-5">
      {activeTab === "customer" && (
      <section id="loan-detail-panel-customer" role="tabpanel" aria-labelledby="loan-detail-tab-customer" tabIndex={0} className="rounded-xl border border-slate-100 bg-white p-5 shadow-sm">
        <h2 className="mb-4 flex items-center gap-2 font-bold text-[#003B3B]"><FiUser /> Customer</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Detail label="Customer ID" value={loan.customer_code || loan.customer_id} />
          <Detail label="Full Name" value={loan.customer_name} />
          <Detail label="Mobile" value={loan.customer_mobile} />
          <Detail label="KYC Status" value={loan.customer_kyc_status} />
          <div className="sm:col-span-2 lg:col-span-4"><Detail label="Address" value={[loan.customer_address, loan.customer_city, loan.customer_district].filter(Boolean).join(", ")} /></div>
        </div>
      </section>
      )}

      {activeTab === "loan" && (
      <section id="loan-detail-panel-loan" role="tabpanel" aria-labelledby="loan-detail-tab-loan" tabIndex={0} className="space-y-5">
      <section className="rounded-xl border border-slate-100 bg-white p-5 shadow-sm">
        <h2 className="mb-4 font-bold text-[#003B3B]">Pledged Jewellery & Loan Amount</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Detail label="Gold Pledge Number" value={loan.gold_pledge_number} />
          <Detail label="Jewellery Type" value={loan.jewellery_type} />
          <Detail label="Metal Type" value={loan.metal_type || "Gold"} />
          <Detail label={`${loan.metal_type || "Gold"} Purity / Quality`} value={loan.gold_purity} />
          <Detail label="Gross Weight" value={`${loan.gross_weight} ${loan.rate_unit === "carat" ? "ct" : "g"}`} />
          <Detail label="Stone Weight" value={`${loan.stone_weight} ${loan.rate_unit === "carat" ? "ct" : "g"}`} />
          <Detail label={`Net ${loan.metal_type || "Gold"} Weight`} value={`${loan.net_gold_weight} ${loan.rate_unit === "carat" ? "ct" : "g"}`} />
          <Detail label={`${loan.metal_type || "Gold"} Valuation`} value={money(loan.gold_valuation)} />
          {loan.gold_rate_per_gram != null && <Detail label="Applied Rate Snapshot" value={`${money(loan.gold_rate_per_gram)} / ${loan.rate_unit === "carat" ? "carat" : "g"}`} />}
          {loan.gold_rate_date && <Detail label="Rate Date" value={dateText(loan.gold_rate_date)} />}
          <Detail label="Manual Bill No" value={loan.manual_bill_no} />
          <Detail label="Invest Shop" value={loan.invest_shop} />
          <Detail label="Loan Amount" value={money(loan.principal_amount)} />
          <Detail label="Current Principal Balance" value={money(loan.outstanding_principal ?? loan.principal_amount)} />
        </div>
      </section>
      {goldImageUrl && (
        <section className="rounded-xl border border-slate-100 bg-white p-5 shadow-sm">
          <h2 className="mb-3 font-bold text-[#003B3B]">Pledged Gold Image</h2>
          <img src={goldImageUrl} alt={`Pledged ${loan.jewellery_type}`} className="max-h-96 w-auto rounded-lg border border-slate-200 object-contain" />
        </section>
      )}
      </section>
      )}

      {activeTab === "terms" && (
      <section id="loan-detail-panel-terms" role="tabpanel" aria-labelledby="loan-detail-tab-terms" tabIndex={0} className="rounded-xl border border-slate-100 bg-white p-5 shadow-sm">
        <h2 className="mb-4 flex items-center gap-2 font-bold text-[#003B3B]"><FiCalendar /> Contract Terms</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Detail label="Interest Type" value={String(loan.interest_type || "").replaceAll("_", " ")} />
          <Detail label="Interest Rate" value={`${rateText(loan.interest_rate)}% / ${String(loan.interest_frequency || "").replaceAll("_", " ")}`} />
          {loan.custom_period_days != null && <Detail label="Custom Interest Period" value={`${loan.custom_period_days} days`} />}
          <Detail label="Calculation Start" value={dateText(loan.interest_calculation_start_date)} />
          <Detail label="Day-Count Convention" value={loan.day_count_convention} />
          <Detail label="Compounding Frequency" value={loan.compounding_frequency} />
          <Detail label="Grace Period" value={`${loan.grace_period_days} days`} />
          <Detail label="Interest-Free Period" value={`${loan.interest_free_days} days`} />
          <Detail label="Late Payment Rate" value={loan.late_payment_interest_rate == null ? "Not set" : `${rateText(loan.late_payment_interest_rate)}%`} />
          <Detail label="Processing Fee" value={money(loan.processing_fee)} />
          <Detail label="Other Charges" value={money(loan.other_charges)} />
          <Detail label="Loan Date" value={dateText(loan.loan_date)} />
          <Detail label="Maturity Date" value={dateText(loan.maturity_date)} />
          <Detail label="Payment Frequency" value={loan.payment_frequency} />
          {loan.fixed_interest_amount != null && <Detail label="Fixed Interest Amount" value={money(loan.fixed_interest_amount)} />}
          {loan.minimum_interest_amount != null && <Detail label="Minimum Interest" value={money(loan.minimum_interest_amount)} />}
          {loan.maximum_interest_amount != null && <Detail label="Maximum Interest" value={money(loan.maximum_interest_amount)} />}
        </div>
        {loan.notes && <div className="mt-3"><Detail label="Notes" value={loan.notes} /></div>}
        {isAwaitingGoldRelease
          ? <Link to={`/admin/loans/completeloan/${loan.id}`} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm font-bold text-amber-900 hover:bg-amber-100"><FiCalendar /> Complete loan and release gold</Link>
          : loan.release_status === "Released with Balance"
            ? <Link to={`/admin/loans/completeloan/${loan.id}`} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm font-bold text-amber-900 hover:bg-amber-100"><FiCalendar /> View gold release and collect balance</Link>
            : loan.release_status !== "Released" && <Link to={`/admin/loans/loanreniwel/${loan.id}`} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-800 hover:bg-emerald-100"><FiCalendar /> Review payment and renew loan</Link>}
      </section>
      )}
      </div>
      </div>
    </main>
  );
}
