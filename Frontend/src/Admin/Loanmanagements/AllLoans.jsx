import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { FiAlertCircle, FiCheck, FiCheckCircle, FiChevronLeft, FiChevronRight, FiCreditCard, FiEdit2, FiEye, FiGrid, FiLayers, FiList, FiPlus, FiPrinter, FiRefreshCw, FiSearch, FiTrash2, FiX } from "react-icons/fi";
import { toast } from "react-hot-toast";
import api from "../../api";
import { printLoanAgreement } from "./loanPrint";
import DateRangeFilter from "../Components/DateRangeFilter";
import StatCardGrid from "../Components/StatCardGrid";
import { isLoanOverdue as isOverdueActiveLoan, isLoanReviewDue } from "./loanPolicy";
import { formatCurrency } from "../../utils/currency";
import useAdminCachedList, { invalidateAdminListCache } from "../useAdminCachedList";
import LoanStickerPrintModal from "./LoanStickerPrintModal";
import { LoanPaymentModal } from "./LoanRenewal";
import { GoldReleaseModal } from "./GoldRelease";

const rateText = (value) => {
  if (value == null || value === "") return "—";
  const rate = Number(value);
  return Number.isFinite(rate) ? rate.toFixed(2) : "—";
};
const dateText = (value) => {
  if (!value) return "—";
  const text = String(value);
  const date = /^\d{4}-\d{2}-\d{2}/.test(text)
    ? new Date(`${text.slice(0, 10)}T00:00:00`)
    : new Date(value);
  return Number.isNaN(date.valueOf()) ? "—" : date.toLocaleDateString("en-IN");
};

function displayStatus(loan) {
  if (loan.release_status === "Released") return "Completed";
  if (loan.release_status === "Pending Release"
    && Number(loan.outstanding_principal ?? loan.principal_amount) === 0) return "Awaiting Gold Release";
  if (isIncompleteLoan(loan)) return "Incomplete Loan";
  return loan.loan_status || "Unknown";
}

function isIncompleteLoan(loan) {
  const principal = Number(loan.outstanding_principal ?? loan.principal_amount);
  const originalPrincipal = Number(loan.principal_amount);
  if (!(principal > 0) || loan.loan_status === "Completed" || loan.release_status === "Released") return false;
  return loan.release_status === "Released with Balance"
    || (Number.isFinite(originalPrincipal) && principal < originalPrincipal - 0.01);
}

function incompletePaymentDue(loan) {
  return Math.max(0, Number(loan.outstanding_principal ?? loan.principal_amount) || 0)
    + Math.max(0, Number(loan.interest_due) || 0);
}

function customerKey(loan) {
  return String(loan.customer_id ?? loan.id ?? loan.customer_code ?? loan.customer_name ?? loan.full_name ?? "");
}

export default function AllLoans() {
  const navigate = useNavigate();
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [viewMode, setViewMode] = useState("table");
  const [currentPage, setCurrentPage] = useState(1);
  const [stickerPrintOpen, setStickerPrintOpen] = useState(false);
  const [paymentLoan, setPaymentLoan] = useState(null);
  const [releaseLoan, setReleaseLoan] = useState(null);
  const [releaseSelectorOpen, setReleaseSelectorOpen] = useState(false);
  const [releaseEligibleLoans, setReleaseEligibleLoans] = useState([]);
  const [selectedReleaseCustomerId, setSelectedReleaseCustomerId] = useState("");
  const [loadingReleaseEligible, setLoadingReleaseEligible] = useState(false);
  const [releaseEligibleError, setReleaseEligibleError] = useState("");
  const [paySelectorOpen, setPaySelectorOpen] = useState(false);
  const [paySelectorMode, setPaySelectorMode] = useState("pay");
  const [selectedPayCustomerId, setSelectedPayCustomerId] = useState("");
  const [loanCustomers, setLoanCustomers] = useState([]);
  const [loadingPayCustomers, setLoadingPayCustomers] = useState(true);
  const [payCustomersError, setPayCustomersError] = useState("");
  const pageSize = 10;
  const now = new Date();
  const todayUtc = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));

  const [dateRange, setDateRange] = useState({ preset: "all", startDate: "", endDate: "" });
  const listCacheKey = `admin:loans:${dateRange.startDate}:${dateRange.endDate}`;
  const {
    data: loans,
    setData: setLoans,
    loading,
    refreshing,
    error,
    refresh: loadLoans
  } = useAdminCachedList(listCacheKey, async () => {
      const { data } = await api.get("/loans", {
        params: { startDate: dateRange.startDate, endDate: dateRange.endDate }
      });
      if (!Array.isArray(data)) throw new Error("The server returned an invalid loan list.");
      return data;
  }, []);

  useEffect(() => {
    let active = true;
    api.get("/loan-customers")
      .then(({ data }) => {
        if (!Array.isArray(data)) throw new Error("The server returned an invalid customer list.");
        if (active) {
          setLoanCustomers(data);
          setPayCustomersError("");
        }
      })
      .catch((error) => {
        console.error("Failed to load customers for loan payment:", error);
        if (active) setPayCustomersError(error.response?.data?.message || error.message || "Could not load customers.");
      })
      .finally(() => {
        if (active) setLoadingPayCustomers(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (error) {
      console.error("Failed to load loans:", error);
      toast.error(error.response?.data?.message || error.message || "Could not load loans.");
    }
  }, [error]);

  const handleDeleteLoan = async (loan) => {
    if (refreshing) return;
    if (!window.confirm(`Permanently delete loan ${loan.loan_number}? This action cannot be undone.`)) return;
    try {
      await api.delete(`/loans/${loan.id}`);
      invalidateAdminListCache("admin:loans");
      setLoans((currentLoans) => currentLoans.filter((item) => item.id !== loan.id));
      toast.success(`Loan ${loan.loan_number} deleted.`);
    } catch (error) {
      console.error("Failed to delete loan:", error);
      toast.error(error.response?.data?.message || "Could not delete loan.");
    }
  };

  useEffect(() => {
    const refreshLoans = () => loadLoans().catch((error) => {
      console.error("Failed to refresh loans:", error);
      toast.error(error.response?.data?.message || error.message || "Could not load loans.");
    });
    window.addEventListener("focus", refreshLoans);
    return () => window.removeEventListener("focus", refreshLoans);
  }, [loadLoans]);

  const loanCounts = loans.reduce((counts, loan) => {
    const status = String(loan.loan_status || "").trim().toLowerCase();
    const released = loan.release_status === "Released";
    const awaitingGoldRelease = loan.release_status === "Pending Release"
      && Number(loan.outstanding_principal ?? loan.principal_amount) === 0;
    if (isIncompleteLoan(loan)) counts.incomplete += 1;
    else if (status === "active" && !awaitingGoldRelease) counts.active += 1;
    if (status === "completed" || released) counts.completed += 1;
    return counts;
  }, { active: 0, incomplete: 0, completed: 0 });
  const incompletePaymentTotal = loans
    .filter(isIncompleteLoan)
    .reduce((total, loan) => total + incompletePaymentDue(loan), 0);
  const overdueLoansCount = loans.filter((loan) => isOverdueActiveLoan(loan, todayUtc)).length;
  const reviewRequiredCount = loans.filter((loan) => isLoanReviewDue(loan, todayUtc)).length;
  const summaryCards = [
    {
      id: "total_loans",
      label: "Total Loans",
      value: loading ? "—" : loans.length.toLocaleString("en-IN"),
      trend: "All gold loans",
      sub: "Loan portfolio",
      icon: <FiLayers />,
      iconStyle: { backgroundColor: "#006D50", color: "#FFFFFF" },
      cardStyle: { backgroundColor: "#123B32", borderColor: "#2C6A55" },
      trendColor: "#86EFAC",
      pulse: true,
      chartColor: "#6EE7B7",
      actionLabel: "Show all loans",
      onAction: () => {
        setStatusFilter("All");
        setCurrentPage(1);
      }
    },
    {
      id: "active_loans",
      label: "Active Loans",
      value: loading ? "—" : loanCounts.active.toLocaleString("en-IN"),
      trend: "Currently running",
      sub: "Active accounts",
      icon: <FiCheckCircle />,
      iconStyle: { background: "linear-gradient(145deg, #F7C84B, #B87500)", color: "#FFFFFF" },
      cardStyle: { backgroundColor: "#3D3019", borderColor: "#8B6D2E" },
      trendColor: "#86EFAC",
      pulse: true,
      chartColor: "#FCD36B",
      actionLabel: "Filter active loans",
      onAction: () => {
        setStatusFilter((prev) => (prev === "Active" ? "All" : "Active"));
        setCurrentPage(1);
      }
    },
    {
      id: "incomplete_loans",
      label: "Incomplete Loans",
      value: loading ? "—" : loanCounts.incomplete.toLocaleString("en-IN"),
      trend: loading ? "—" : `${formatCurrency(incompletePaymentTotal)} total due`,
      sub: "Total incomplete payment due",
      icon: <FiCreditCard />,
      iconStyle: { backgroundColor: "#006D50", color: "#FFFFFF" },
      cardStyle: { backgroundColor: "#14324A", borderColor: "#35719A" },
      trendColor: "#FCD34D",
      pulse: false,
      chartColor: "#7DD3FC",
      actionLabel: "Filter incomplete loans",
      onAction: () => {
        setStatusFilter((prev) => (prev === "Incomplete Loan" ? "All" : "Incomplete Loan"));
        setCurrentPage(1);
      }
    },
    {
      id: "completed_loans",
      label: "Completed Loans",
      value: loading ? "—" : loanCounts.completed.toLocaleString("en-IN"),
      trend: "Closed & released",
      sub: "Settled accounts",
      icon: <FiCheck />,
      iconStyle: { backgroundColor: "#0F766E", color: "#FFFFFF" },
      cardStyle: { backgroundColor: "#163B3A", borderColor: "#34736B" },
      trendColor: "#5EEAD4",
      pulse: false,
      chartColor: "#5EEAD4",
      actionLabel: "Filter completed loans",
      onAction: () => {
        setStatusFilter((prev) => (prev === "Completed" ? "All" : "Completed"));
        setCurrentPage(1);
      }
    },
    {
      id: "overdue_loans",
      label: "Overdue Loans",
      value: loading ? "—" : overdueLoansCount.toLocaleString("en-IN"),
      trend: overdueLoansCount > 0 ? "Past maturity" : "No overdue",
      sub: "Requires attention",
      icon: <FiAlertCircle />,
      iconStyle: { backgroundColor: "#BE123C", color: "#FFFFFF" },
      cardStyle: { backgroundColor: "#472333", borderColor: "#98445D" },
      trendColor: overdueLoansCount > 0 ? "#FDA4AF" : "#86EFAC",
      pulse: false,
      chartColor: "#FDA4AF",
      actionLabel: "View overdue loans",
      onAction: () => navigate("/admin/loans/overdueloans")
    }
  ];
  const query = searchTerm.trim().toLowerCase();
  const filteredLoans = loans.filter((loan) => {
    const matchesSearch = !query || [
      loan.loan_number, loan.customer_name, loan.customer_code, loan.customer_mobile
    ].some((value) => String(value || "").toLowerCase().includes(query));
    const matchesStatus = statusFilter === "All"
      || String(displayStatus(loan)).trim().toLowerCase() === statusFilter.toLowerCase();
    return matchesSearch && matchesStatus;
  });
  const totalPages = Math.max(1, Math.ceil(filteredLoans.length / pageSize));
  const activePage = Math.min(currentPage, totalPages);
  const paginatedLoans = filteredLoans.slice((activePage - 1) * pageSize, activePage * pageSize);
  const payableLoans = loans.filter((loan) => loan.loan_status === "Active"
    && loan.release_status !== "Released");
  const selectedCustomerLoans = payableLoans.filter((loan) => customerKey(loan) === selectedPayCustomerId);
  const selectedReleaseLoans = releaseEligibleLoans.filter(
    (loan) => customerKey(loan) === selectedReleaseCustomerId
  );
  const releaseEligibleCustomerIds = new Set(releaseEligibleLoans.map(customerKey));
  const releaseEligibleCustomers = loanCustomers.filter(
    (customer) => releaseEligibleCustomerIds.has(String(customer.id))
  );
  const openReleaseSelector = async () => {
    setSelectedReleaseCustomerId("");
    setReleaseSelectorOpen(true);
    setLoadingReleaseEligible(true);
    setReleaseEligibleError("");
    try {
      const { data } = await api.get("/loans/gold-release");
      if (!Array.isArray(data)) throw new Error("The server returned an invalid gold release list.");
      setReleaseEligibleLoans(data);
    } catch (error) {
      console.error("Failed to load eligible gold releases:", error);
      setReleaseEligibleError(error.response?.data?.message || error.message || "Could not load eligible gold releases.");
    } finally {
      setLoadingReleaseEligible(false);
    }
  };
  const getStatusStyle = (status) => {
    switch (String(status || "").trim().toLowerCase()) {
      case "active": return "bg-emerald-50 text-emerald-700";
      case "incomplete loan": return "bg-amber-50 text-amber-800";
      case "inactive": return "bg-amber-50 text-amber-700";
      case "suspended": return "bg-rose-50 text-rose-700";
      case "completed": return "bg-slate-100 text-slate-600";
      case "pending": return "bg-blue-50 text-blue-700";
      case "awaiting gold release": return "bg-amber-50 text-amber-800";
      default: return "bg-slate-100 text-slate-600";
    }
  };

  return (
    <main className="space-y-6 p-2 sm:p-2">

      <header className="relative isolate overflow-hidden rounded-3xl bg-gradient-to-br from-[#064A41] via-[#056458] to-[#087568] px-5 py-7 text-white shadow-lg shadow-emerald-950/10 sm:px-8 sm:py-8">
        <div className="pointer-events-none absolute -right-12 -top-24 -z-10 h-64 w-64 rounded-full border-[30px] border-white/5" />
        <div className="pointer-events-none absolute inset-y-0 right-0 -z-10 w-1/2 bg-gradient-to-l from-white/[0.06] to-transparent" />
        <div className="relative flex flex-col items-start justify-between gap-5 sm:flex-row sm:items-center">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-200">Loan Management</p>
            <h1 className="mt-1 text-2xl font-extrabold tracking-tight sm:text-3xl">All Loans</h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-white/75">Review and manage your gold loan accounts.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={openReleaseSelector} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-white/20 focus:outline-none focus:ring-4 focus:ring-white/20">
              <FiCheckCircle size={16} /> Gold Release
            </button>
            <button type="button" onClick={() => {
              setPaySelectorMode("renew");
              setSelectedPayCustomerId("");
              setPaySelectorOpen(true);
            }} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-amber-200/50 bg-amber-300 px-4 py-2.5 text-sm font-bold text-amber-950 transition hover:bg-amber-200 focus:outline-none focus:ring-4 focus:ring-amber-200/40">
              <FiRefreshCw size={16} /> Gold Renew
            </button>
            <button type="button" onClick={() => {
              setPaySelectorMode("pay");
              setSelectedPayCustomerId("");
              setPaySelectorOpen(true);
            }} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-white/20 focus:outline-none focus:ring-4 focus:ring-white/20">
              <FiCreditCard size={16} /> Pay
            </button>
            <button type="button" onClick={() => setStickerPrintOpen(true)} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-white/20 focus:outline-none focus:ring-4 focus:ring-white/20">
              <FiPrinter size={16} /> Loan Sticker Print
            </button>
            <Link to="/admin/loans/createloan" className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-white bg-white px-4 py-2.5 text-sm font-bold text-[#064A41] transition hover:bg-emerald-50 focus:outline-none focus:ring-4 focus:ring-white/30">
              <FiPlus size={16} /> Create Loan
            </Link>
          </div>
        </div>
      </header>

      <section aria-label="Loan summary">
        <StatCardGrid
          gridClassName="grid grid-cols-1 gap-x-2 gap-y-[20px] sm:grid-cols-2 xl:grid-cols-5"
          cards={summaryCards}
        />
      </section>

      {!loading && (overdueLoansCount > 0 || reviewRequiredCount > 0) && (
        <section role="alert" className="flex flex-col gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-800 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <FiAlertCircle className="mt-0.5 shrink-0 text-rose-600" size={20} aria-hidden="true" />
            <div>
              {overdueLoansCount > 0 && <><p className="font-bold">{overdueLoansCount} {overdueLoansCount === 1 ? "loan is" : "loans are"} overdue</p><p className="mt-0.5 text-sm text-rose-700">Maturity date and grace period have passed for active loans with an outstanding balance.</p></>}
              {reviewRequiredCount > 0 && <p className="mt-1 text-sm font-semibold text-rose-800">{reviewRequiredCount} {reviewRequiredCount === 1 ? "account has" : "accounts have"} reached the 15-month review point. Authorized manual review is required; collateral is not automatically seized or forfeited.</p>}
            </div>
          </div>
          <Link to="/admin/loans/overdueloans" className="inline-flex shrink-0 items-center gap-1 self-start rounded-lg bg-rose-700 px-3 py-2 text-sm font-bold text-white transition hover:bg-rose-800 sm:self-auto">
            View overdue loans
          </Link>
        </section>
      )}

      <section aria-label="Loan list controls" className="grid grid-cols-2 items-center gap-2 rounded-2xl border border-slate-200/80 bg-white p-3 shadow-[0_2px_10px_rgba(15,23,42,0.04)] sm:flex sm:flex-wrap sm:gap-3 sm:p-4 xl:flex-nowrap">
       
        <label className="relative col-span-2 min-w-0 w-full sm:col-span-1 sm:w-1/4 sm:min-w-[200px] sm:flex-none xl:w-[240px] xl:flex-none">
          <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <span className="sr-only">Search loans</span>
          <input type="search" placeholder="Search loans by number, customer..." value={searchTerm} onChange={(event) => { setSearchTerm(event.target.value); setCurrentPage(1); }}
            className="w-full rounded-xl border border-slate-200 bg-slate-50/80 py-3 pl-10 pr-4 text-sm font-medium text-slate-700 outline-none transition placeholder:font-normal placeholder:text-slate-400 hover:border-slate-300 focus:border-[#008577] focus:bg-white focus:ring-4 focus:ring-emerald-700/10" />
        </label>

        
        <DateRangeFilter
          onApply={(range) => { setCurrentPage(1); setDateRange(range); }}
          className="w-full min-w-0 sm:w-auto"
          controlClassName="w-full min-w-0 sm:w-auto"
        />
          <select aria-label="Filter loans by status" value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setCurrentPage(1); }}
            className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-3 text-sm font-semibold text-slate-600 outline-none transition hover:border-slate-300 focus:border-[#008577] focus:ring-4 focus:ring-emerald-700/10 sm:w-[190px] sm:min-w-[142px] sm:shrink-0 sm:px-4">
            <option value="All">All Statuses</option>
            {["Active", "Incomplete Loan", "Suspended", "Awaiting Gold Release", "Inactive", "Completed", "Pending"].map((status) => <option key={status} value={status}>{status}</option>)}
          </select>
        <div className="col-span-2 flex justify-end sm:ml-auto sm:col-span-1">
          <div className="flex rounded-xl border border-slate-200 bg-slate-100/80 p-1">
            <button type="button" onClick={() => setViewMode("table")} aria-label="List view" aria-pressed={viewMode === "table"} className={`rounded-lg p-2.5 transition-all ${viewMode === "table" ? "bg-[#064A41] text-white shadow-sm" : "text-slate-400 hover:text-slate-700"}`}><FiList size={17} /></button>
            <button type="button" onClick={() => setViewMode("grid")} aria-label="Card view" aria-pressed={viewMode === "grid"} className={`rounded-lg p-2.5 transition-all ${viewMode === "grid" ? "bg-[#064A41] text-white shadow-sm" : "text-slate-400 hover:text-slate-700"}`}><FiGrid size={17} /></button>
          </div>
        </div>

      </section>

     
      {viewMode === "table" ? (
        <section aria-label="Loans in table view" className="overflow-hidden  bg-white">
          <div className="flex flex-col gap-1 border-b border-slate-100 px-5 py-0 sm:flex-row sm:items-center sm:justify-between">
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] border-separate border-spacing-0 text-left">
              <thead><tr className="bg-[#064A41] text-[11px] font-bold uppercase tracking-[0.08em] text-emerald-50/90">
                {["S No", "Loan Number", "Customer", "Invest Shop", "Principal", "Interest Due", "Maturity", "Status", "Actions"].map((title) => <th key={title} scope="col" className="whitespace-nowrap first:rounded-tl-xl last:rounded-tr-xl px-4 py-4">{title}</th>)}
              </tr></thead>
              <tbody className="divide-y divide-slate-100/80">
                {loading ? <tr><td colSpan="9" className="text-center text-sm font-medium text-slate-400 px-4 py-4">Loading loans...</td></tr>
                  : filteredLoans.length === 0 ? <tr><td colSpan="9" className="text-center text-sm font-medium text-slate-400 px-4 py-4">{loans.length === 0 ? "No loans created yet." : "No loans match your search or status filter."}</td></tr>
                    : paginatedLoans.map((loan, index) => (
                      <tr key={loan.id} className="text-sm transition-colors hover:bg-emerald-50/55">
                        <td className="whitespace-nowrap text-xs font-medium tabular-nums text-slate-400 px-4 py-4">{(activePage - 1) * pageSize + index + 1}</td>
                        <td className="whitespace-nowrap font-bold text-[#064A41] px-4 py-4">{loan.loan_number}</td>
                        <td className="px-4 py-4"><div className="flex min-w-[145px] items-center gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-xs font-bold uppercase text-[#087263] ring-1 ring-inset ring-emerald-800/5">{String(loan.customer_name || "?").trim().charAt(0)}</span><span className="min-w-0"><span className="block truncate font-semibold text-slate-800">{loan.customer_name || "—"}</span><span className="mt-0.5 block text-xs text-slate-400">{loan.customer_code || "—"}</span></span></div></td>
                        <td className="max-w-[180px] truncate px-4 py-4 text-slate-600" title={loan.invest_shop || ""}>{loan.invest_shop || "—"}</td>
                        <td className="whitespace-nowrap font-bold tabular-nums text-slate-800 px-4 py-4">{formatCurrency(loan.outstanding_principal ?? loan.principal_amount)}</td>
                        <td className="whitespace-nowrap px-4 py-4"><span className="font-semibold text-slate-700">{formatCurrency(loan.interest_due)}</span><span className="mt-1 block text-xs text-slate-500">{rateText(loan.interest_rate)}%</span></td>
                        <td className="whitespace-nowrap px-4 py-4">
                          <span className={isOverdueActiveLoan(loan, todayUtc) ? "font-bold text-rose-700" : "text-slate-600"}>{dateText(loan.maturity_date)}</span>
                          {isOverdueActiveLoan(loan, todayUtc) && <span className="ml-2 inline-flex items-center rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-rose-700">Overdue</span>}
                          {isLoanReviewDue(loan, todayUtc) && <span className="ml-2 inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800" title="15 months since loan date; authorized manual review required">Review</span>}
                        </td>
                        <td className="whitespace-nowrap px-4 py-4"><span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-bold ${getStatusStyle(displayStatus(loan))}`}><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current opacity-70" />{displayStatus(loan)}</span></td>
                        <td className="whitespace-nowrap px-4 py-4">
                          <div className="flex items-center gap-1">
                            {loan.loan_status === "Active" && Number(loan.outstanding_principal ?? loan.principal_amount) > 0 && loan.release_status !== "Released" && (
                              <button type="button" disabled={refreshing} onClick={() => setPaymentLoan(loan)} aria-label={`Pay loan ${loan.loan_number}`} title="Pay loan" className="rounded-lg bg-[#064A41] px-2.5 py-2 text-xs font-bold text-white transition hover:bg-[#087263] focus:outline-none focus:ring-2 focus:ring-emerald-600/30 disabled:cursor-not-allowed disabled:opacity-50">Pay</button>
                            )}
                            <Link to={`/admin/loans/details/${loan.id}`} aria-label={`View loan ${loan.loan_number}`} title="View loan" className="rounded-lg p-2 text-slate-400 transition hover:bg-teal-50 hover:text-[#008577] focus:outline-none focus:ring-2 focus:ring-teal-600/30"><FiEye size={16} /></Link>
                            {Number(loan.outstanding_principal ?? loan.principal_amount) > 0 && loan.loan_status !== "Completed" && !["Released", "Released with Balance"].includes(loan.release_status) && <Link to={`/admin/loans/edit/${loan.id}`} aria-label={`Edit loan ${loan.loan_number}`} title="Edit loan" className="rounded-lg p-2 text-slate-400 transition hover:bg-blue-50 hover:text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-600/30"><FiEdit2 size={16} /></Link>}
                            {loan.release_status === "Pending Release" && Number(loan.outstanding_principal ?? loan.principal_amount) === 0 && <Link to={`/admin/loans/completeloan/${loan.id}`} aria-label={`Complete loan ${loan.loan_number}`} title="Complete Loan" className="rounded-lg p-2 text-amber-600 transition hover:bg-amber-50 hover:text-amber-800"><FiCheckCircle size={16} /></Link>}
                            <button type="button" disabled={refreshing} onClick={() => printLoanAgreement(loan.id)} aria-label={`Print or download loan ${loan.loan_number}`} title="Print / Download PDF" className="rounded-lg p-2 text-slate-400 transition hover:bg-emerald-50 hover:text-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 disabled:cursor-not-allowed disabled:opacity-50"><FiPrinter size={16} /></button>
                            <button type="button" disabled={refreshing} onClick={() => handleDeleteLoan(loan)} aria-label={`Delete loan ${loan.loan_number}`} title="Delete loan" className="rounded-lg p-2 text-slate-400 transition hover:bg-rose-50 hover:text-rose-700 focus:outline-none focus:ring-2 focus:ring-rose-600/30 disabled:cursor-not-allowed disabled:opacity-50"><FiTrash2 size={16} /></button>
                          </div>
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        loading ? <section className="rounded-2xl border border-slate-200 bg-white px-4 py-16 text-center text-sm font-medium text-slate-400">Loading loans...</section>
          : filteredLoans.length === 0 ? <section className="rounded-2xl border border-slate-200 bg-white px-4 py-16 text-center text-sm font-medium text-slate-400">{loans.length === 0 ? "No loans created yet." : "No loans match your search or status filter."}</section>
            : <section aria-label="Loans in card view" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {paginatedLoans.map((loan) => (
                <article key={loan.id} className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_10px_rgba(15,23,42,0.04)] transition duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-slate-900/[0.06]">
                  <div className="flex items-start justify-between gap-3">
                    <div><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Loan Number</p><h2 className="mt-1 font-extrabold text-[#064A41]">{loan.loan_number}</h2></div>
                    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-bold ${getStatusStyle(displayStatus(loan))}`}><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current opacity-70" />{displayStatus(loan)}</span>
                  </div>
                  <div className="mt-4 border-t border-slate-100 pt-4">
                    <div className="flex items-center gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-xs font-bold uppercase text-[#087263]">{String(loan.customer_name || "?").trim().charAt(0)}</span><div className="min-w-0"><p className="truncate font-semibold text-slate-800">{loan.customer_name || "—"}</p><p className="mt-0.5 text-xs text-slate-400">{loan.customer_code || "—"}</p></div></div>
                    <p className="mt-2 text-xs text-slate-500">{loan.customer_mobile || "Mobile number unavailable"}</p>
                    <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                      <div><dt className="text-xs font-medium text-slate-400">Principal</dt><dd className="mt-1 font-bold text-[#064A41]">{formatCurrency(loan.outstanding_principal ?? loan.principal_amount)}</dd></div>
                      <div><dt className="text-xs text-slate-500">Maturity</dt><dd className={`mt-1 font-semibold ${isOverdueActiveLoan(loan, todayUtc) ? "text-rose-700" : "text-slate-700"}`}>{dateText(loan.maturity_date)}{isOverdueActiveLoan(loan, todayUtc) && <span className="ml-2 text-[10px] font-bold uppercase text-rose-700">Overdue</span>}{isLoanReviewDue(loan, todayUtc) && <span className="ml-2 text-[10px] font-bold uppercase text-amber-800">Review</span>}</dd></div>
                      <div><dt className="text-xs font-medium text-slate-400">Interest Due</dt><dd className="mt-1 font-semibold text-slate-700">{formatCurrency(loan.interest_due)}</dd><dd className="text-xs text-slate-500">{rateText(loan.interest_rate)}%</dd></div>
                      <div><dt className="text-xs font-medium text-slate-400">Interest Amount</dt><dd className="mt-1 font-semibold text-slate-700">{loan.fixed_interest_amount == null ? "—" : formatCurrency(loan.fixed_interest_amount)}</dd></div>
                    </dl>
                    <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                      <Link to={`/admin/loans/details/${loan.id}`} className="inline-flex items-center gap-1.5 text-sm font-bold text-[#008577] hover:underline"><FiEye /> View details</Link>
                      <div className="flex items-center gap-1">
                        {loan.loan_status === "Active" && Number(loan.outstanding_principal ?? loan.principal_amount) > 0 && loan.release_status !== "Released" && (
                          <button type="button" disabled={refreshing} onClick={() => setPaymentLoan(loan)} aria-label={`Pay loan ${loan.loan_number}`} title="Pay loan" className="rounded-lg bg-[#064A41] px-2.5 py-2 text-xs font-bold text-white transition hover:bg-[#087263] disabled:cursor-not-allowed disabled:opacity-50">Pay</button>
                        )}
                        <button type="button" disabled={refreshing} onClick={() => printLoanAgreement(loan.id)} aria-label={`Print or download loan ${loan.loan_number}`} title="Print / Download PDF" className="rounded-lg p-2 text-slate-400 transition hover:bg-emerald-50 hover:text-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"><FiPrinter size={16} /></button>
                        {loan.release_status === "Pending Release" && Number(loan.outstanding_principal ?? loan.principal_amount) === 0 && <Link to={`/admin/loans/completeloan/${loan.id}`} aria-label={`Complete loan ${loan.loan_number}`} title="Complete Loan" className="rounded-lg p-2 text-amber-600 transition hover:bg-amber-50 hover:text-amber-800"><FiCheckCircle size={16} /></Link>}
                        {Number(loan.outstanding_principal ?? loan.principal_amount) > 0 && loan.loan_status !== "Completed" && !["Released", "Released with Balance"].includes(loan.release_status) && <Link to={`/admin/loans/edit/${loan.id}`} aria-label={`Edit loan ${loan.loan_number}`} title="Edit loan" className="rounded-lg p-2 text-slate-400 transition hover:bg-blue-50 hover:text-blue-700"><FiEdit2 size={16} /></Link>}
                        <button type="button" onClick={() => handleDeleteLoan(loan)} aria-label={`Delete loan ${loan.loan_number}`} title="Delete loan" className="rounded-lg p-2 text-slate-400 transition hover:bg-rose-50 hover:text-rose-700"><FiTrash2 size={16} /></button>
                      </div>
                    </div>
                  </div>
                </article>
              ))}
            </section>
      )}
      {filteredLoans.length > pageSize && (
        <nav aria-label="Loan list pagination" className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <p className="text-sm text-slate-500">
            Showing <span className="font-semibold text-slate-800">{(activePage - 1) * pageSize + 1}–{Math.min(activePage * pageSize, filteredLoans.length)}</span>
            {" "}of <span className="font-semibold text-slate-800">{filteredLoans.length}</span> loans
          </p>
          <div className="flex items-center justify-between gap-2 sm:justify-end">
            <button
              type="button"
              onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
              disabled={activePage === 1}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <FiChevronLeft size={16} /> Previous
            </button>
            <span className="px-2 text-sm font-semibold text-slate-600">Page {activePage} of {totalPages}</span>
            <button
              type="button"
              onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
              disabled={activePage === totalPages}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next <FiChevronRight size={16} />
            </button>
          </div>
        </nav>
      )}
      {releaseSelectorOpen && <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-slate-950/60 p-3 backdrop-blur-sm sm:p-5" onMouseDown={(event) => {
        if (event.target === event.currentTarget) setReleaseSelectorOpen(false);
      }}>
        <section role="dialog" aria-modal="true" aria-labelledby="select-gold-release-title" className="my-auto w-full max-w-xl overflow-hidden rounded-2xl bg-white shadow-2xl">
          <div className="flex items-center justify-between bg-gradient-to-r from-[#064A41] to-[#087568] px-5 py-4 text-white">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-emerald-200">All Loans</p>
              <h2 id="select-gold-release-title" className="mt-1 text-lg font-black">Select a loan for gold release</h2>
            </div>
            <button type="button" onClick={() => setReleaseSelectorOpen(false)} aria-label="Close gold release selection" className="rounded-lg p-2 text-white/80 transition hover:bg-white/10 hover:text-white"><FiX size={20} /></button>
          </div>
          <div className="space-y-4 p-5">
            {releaseEligibleError ? (
              <p role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{releaseEligibleError}</p>
            ) : loadingReleaseEligible ? (
              <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">Loading eligible loans...</p>
            ) : releaseEligibleLoans.length === 0 ? (
              <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">No fully paid loans are awaiting gold release.</p>
            ) : loadingPayCustomers ? (
              <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">Loading customers...</p>
            ) : payCustomersError ? (
              <p role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{payCustomersError}</p>
            ) : (
              <>
                <label className="block text-sm font-semibold text-slate-700">Customer with completed loans
                  <select value={selectedReleaseCustomerId} onChange={(event) => setSelectedReleaseCustomerId(event.target.value)} className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 outline-none focus:border-[#008577]">
                    <option value="">Select a customer</option>
                    {releaseEligibleCustomers.map((customer) => <option key={customer.id} value={String(customer.id)}>
                      {customer.full_name} · {customer.customer_code || `ID ${customer.id}`}{customer.mobile ? ` · ${customer.mobile}` : ""}
                    </option>)}
                  </select>
                </label>
                <section aria-label="Eligible gold release loans" className="space-y-3">
                  {!selectedReleaseCustomerId ? (
                    <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-500">Select a customer to view loans awaiting gold release.</p>
                  ) : selectedReleaseLoans.length === 0 ? (
                    <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-500">This customer has no fully paid loans awaiting gold release.</p>
                  ) : selectedReleaseLoans.map((loan) => (
                    <div key={loan.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-[#064A41]">{loan.loan_number}</p>
                        <p className="mt-1 text-xs text-slate-500">Outstanding: <strong className="text-slate-700">{formatCurrency(loan.outstanding_principal ?? loan.principal_amount)}</strong></p>
                      </div>
                      <button type="button" onClick={() => {
                        setReleaseSelectorOpen(false);
                        setReleaseLoan(loan);
                      }} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#064A41] px-3 py-2 text-xs font-bold text-white transition hover:bg-[#087263]">
                        <FiCheckCircle size={14} /> Open release
                      </button>
                    </div>
                  ))}
                </section>
              </>
            )}
          </div>
        </section>
      </div>}
      {releaseLoan && <GoldReleaseModal
        loan={releaseLoan}
        completionPage
        onClose={() => setReleaseLoan(null)}
        onReleased={(updatedLoan) => {
          invalidateAdminListCache("admin:loans");
          setLoans((current) => current.map((item) => item.id === updatedLoan.id ? { ...item, ...updatedLoan } : item));
          setReleaseEligibleLoans((current) => current.filter((item) => item.id !== updatedLoan.id));
        }}
      />}
      {paymentLoan && <LoanPaymentModal
        loan={paymentLoan}
        onClose={() => setPaymentLoan(null)}
        onLoanUpdated={(updatedLoan) => {
          invalidateAdminListCache("admin:loans");
          setLoans((current) => current.map((item) => item.id === updatedLoan.id ? { ...item, ...updatedLoan } : item));
        }}
      />}
      {paySelectorOpen && <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-slate-950/60 p-3 backdrop-blur-sm sm:p-5" onMouseDown={(event) => {
        if (event.target === event.currentTarget) setPaySelectorOpen(false);
      }}>
        <section role="dialog" aria-modal="true" aria-labelledby="select-loan-payment-title" className="my-auto w-full max-w-xl overflow-hidden rounded-2xl bg-white shadow-2xl">
          <div className="flex items-center justify-between bg-gradient-to-r from-[#064A41] to-[#087568] px-5 py-4 text-white">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-emerald-200">All Loans</p>
              <h2 id="select-loan-payment-title" className="mt-1 text-lg font-black">Select a customer to {paySelectorMode === "renew" ? "renew" : "pay"}</h2>
            </div>
            <button type="button" onClick={() => setPaySelectorOpen(false)} aria-label="Close loan selection" className="rounded-lg p-2 text-white/80 transition hover:bg-white/10 hover:text-white"><FiX size={20} /></button>
          </div>
          <div className="space-y-4 p-5">
            {payCustomersError ? (
              <p role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{payCustomersError}</p>
            ) : loadingPayCustomers ? (
              <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">Loading customers...</p>
            ) : (
              <>
                <label className="block text-sm font-semibold text-slate-700">Customer
                  <select value={selectedPayCustomerId} onChange={(event) => {
                    setSelectedPayCustomerId(event.target.value);
                  }} className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 outline-none focus:border-[#008577]">
                    <option value="">Select a customer</option>
                    {loanCustomers.map((customer) => <option key={customer.id} value={String(customer.id)}>
                      {customer.full_name} · {customer.customer_code || `ID ${customer.id}`}{customer.mobile ? ` · ${customer.mobile}` : ""}
                    </option>)}
                  </select>
                </label>
                <section aria-label={`Active loans available for ${paySelectorMode === "renew" ? "renewal" : "payment"}`} className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">Active loans available for {paySelectorMode === "renew" ? "renewal" : "payment"}</h3>
                  {!selectedPayCustomerId ? (
                    <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-500">Select a customer to view their active loans.</p>
                  ) : selectedCustomerLoans.length === 0 ? (
                    <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-500">This customer has no active loans available for {paySelectorMode === "renew" ? "renewal" : "payment"}.</p>
                  ) : selectedCustomerLoans.map((loan) => (
                    <div key={loan.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-[#064A41]">{loan.loan_number}</p>
                        <p className="mt-1 text-xs text-slate-500">Outstanding: <strong className="text-slate-700">{formatCurrency(loan.outstanding_principal ?? loan.principal_amount)}</strong> · Maturity: {dateText(loan.maturity_date)}</p>
                      </div>
                      <button type="button" disabled={refreshing} onClick={() => {
                        setPaySelectorOpen(false);
                        setPaymentLoan(loan);
                      }} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#064A41] px-3 py-2 text-xs font-bold text-white transition hover:bg-[#087263] disabled:cursor-not-allowed disabled:opacity-50">
                        {paySelectorMode === "renew" ? <><FiRefreshCw size={14} /> Renew</> : <><FiCreditCard size={14} /> Pay</>}
                      </button>
                    </div>
                  ))}
                </section>
              </>
            )}
          </div>
        </section>
      </div>}
      {stickerPrintOpen && <LoanStickerPrintModal onClose={() => setStickerPrintOpen(false)} />}
    </main>
  );
}
