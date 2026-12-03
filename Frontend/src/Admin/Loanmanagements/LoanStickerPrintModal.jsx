import { useEffect, useMemo, useState } from "react";
import { FiChevronLeft, FiChevronRight, FiDownload, FiPrinter, FiUsers, FiX } from "react-icons/fi";
import { toast } from "react-hot-toast";
import api from "../../api";
import { getReceiptSettings } from "../Pages/receiptSettings";
import {
  formatStickerAmount,
  formatStickerDate,
  getStickerLayout,
  getUniqueStickerLoans,
  paginateStickerLoans
} from "./loanStickerUtils";
import { createLoanStickerPdf } from "./loanStickerPdf";

const EMPTY_SETTINGS = { shopName: "Sri Golds" };

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function loanLabel(loan) {
  return loan.loan_number || `LOAN-${loan.id}`;
}

function renderStickerHtml(loan, shopName) {
  return `<article class="sticker">
    <div class="brand">${escapeHtml(shopName)}</div>
    <div class="customer">${escapeHtml(loan.customer_name || "Customer name unavailable")}</div>
    <div class="loan-number">Loan ${escapeHtml(loanLabel(loan))}</div>
    <div class="details">
      <div>Mobile: ${escapeHtml(loan.customer_mobile || "—")}</div>
      <div class="dates">
        <span>Date: ${escapeHtml(formatStickerDate(loan.loan_date))}</span>
        <span>Due: ${escapeHtml(formatStickerDate(loan.maturity_date))}</span>
      </div>
    </div>
  </article>`;
}

function createPrintDocument({ loans, shopName, width, height, mode, layout, autoPrint }) {
  const stickers = loans.map((loan) => renderStickerHtml(loan, shopName));
  const pages = paginateStickerLoans(stickers, layout.capacity);
  const sheets = mode === "a4"
    ? pages.map((page) => `<section class="sheet">${page.join("")}</section>`).join("")
    : pages.map((page) => `<section class="thermal-page">${page.join("")}</section>`).join("");
  const pageRules = mode === "a4"
    ? `@page{size:A4 portrait;margin:5mm}.sheet{width:200mm;height:287mm;display:grid;grid-template-columns:repeat(${layout.columns},${width}mm);grid-auto-rows:${height}mm;gap:${layout.gap}mm;align-content:start;break-after:page;page-break-after:always}`
    : `@page{size:${width}mm ${height}mm;margin:0}.thermal-page{width:${width}mm;height:${height}mm;break-after:page;page-break-after:always}.thermal-page .sticker{width:${width}mm;height:${height}mm}`;

  return `<!doctype html><html><head><meta charset="utf-8"><title>Loan Identification Stickers</title><style>
    *{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff;color:#111;font-family:Arial,sans-serif}
    ${pageRules}
    .sticker{position:relative;overflow:hidden;width:${width}mm;height:${height}mm;padding:1.5mm;border:.25mm solid #064a41;border-radius:1mm;background:#fff;color:#111;break-inside:avoid}
    .brand{max-width:100%;overflow:hidden;color:#064a41;font-size:7pt;font-weight:800;line-height:1.1;white-space:nowrap;text-overflow:ellipsis}
    .customer{max-width:100%;overflow:hidden;margin-top:.6mm;font-size:8pt;font-weight:800;line-height:1.1;white-space:nowrap;text-overflow:ellipsis}
    .loan-number{margin-top:.4mm;color:#064a41;font-size:7pt;font-weight:800;line-height:1.1}
    .details{max-width:100%;margin-top:.6mm;font-size:5.7pt;line-height:1.3}
    .details>div{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
    .details .dates{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:1mm}
    .details .dates span{overflow:hidden;text-overflow:ellipsis}
    ${mode === "thermal" ? "" : "@media screen{body{padding:10px}.sheet{margin:0 auto 16px;border:1px dashed #94a3b8}}"}
    @media print{html,body{margin:0!important;padding:0!important}.sheet{border:0;margin:0} .sticker{print-color-adjust:exact;-webkit-print-color-adjust:exact}}
    </style></head><body>${sheets}${autoPrint ? "<script>window.addEventListener('load',()=>{window.focus();window.print()},{once:true})</script>" : ""}</body></html>`;
}

function StickerPreview({ loan, shopName, width, height }) {
  return (
    <article
      className="relative shrink-0 overflow-hidden rounded border border-[#064A41] bg-white p-[1.5mm] text-slate-900 shadow-sm"
      style={{ width: `${width}mm`, height: `${height}mm` }}
    >
      <div className="truncate text-[7pt] font-extrabold leading-tight text-[#064A41]">{shopName}</div>
      <div className="mt-[0.6mm] truncate text-[8pt] font-extrabold leading-tight">{loan.customer_name || "Customer name unavailable"}</div>
      <div className="mt-[0.4mm] truncate text-[7pt] font-extrabold leading-tight text-[#064A41]">Loan {loanLabel(loan)}</div>
      <div className="mt-[0.6mm] space-y-[0.5mm] text-[5.7pt] leading-tight">
        <div className="truncate">Mobile: {loan.customer_mobile || "—"}</div>
        <div className="grid grid-cols-2 gap-x-1">
          <div className="truncate">Date: {formatStickerDate(loan.loan_date)}</div>
          <div className="truncate">Due: {formatStickerDate(loan.maturity_date)}</div>
        </div>
      </div>
    </article>
  );
}

export default function LoanStickerPrintModal({ onClose, inline = false }) {
  const [loans, setLoans] = useState([]);
  const [receiptSettings, setReceiptSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [mode, setMode] = useState("customer");
  const [customerId, setCustomerId] = useState("");
  const [selectedLoanIds, setSelectedLoanIds] = useState(new Set());
  const [layoutMode, setLayoutMode] = useState("a4");
  const [stickerWidth, setStickerWidth] = useState("50");
  const [stickerHeight, setStickerHeight] = useState("20");
  const [previewPageIndex, setPreviewPageIndex] = useState(0);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([api.get("/loans"), getReceiptSettings()])
      .then(([loanResponse, settings]) => {
        if (!Array.isArray(loanResponse.data)) throw new Error("The server returned an invalid loan list.");
        if (!active) return;
        setLoans(getUniqueStickerLoans(loanResponse.data));
        setReceiptSettings(settings);
      })
      .catch((error) => {
        console.error("Failed to load loan sticker data:", error);
        if (active) setLoadError(error.response?.data?.message || error.message || "Could not load loans and shop settings.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const customers = useMemo(() => {
    const customerMap = new Map();
    for (const loan of loans) {
      if (loan.customer_id == null) continue;
      const key = String(loan.customer_id);
      if (!customerMap.has(key)) {
        customerMap.set(key, {
          id: key,
          name: loan.customer_name || "Customer name unavailable",
          code: loan.customer_code || "",
          mobile: loan.customer_mobile || ""
        });
      }
    }
    return [...customerMap.values()].sort((first, second) => first.name.localeCompare(second.name));
  }, [loans]);

  const customerLoans = useMemo(() => (
    customerId ? loans.filter((loan) => String(loan.customer_id) === customerId) : []
  ), [customerId, loans]);
  const visibleLoans = mode === "all" ? loans : customerLoans;
  const selectedLoans = visibleLoans.filter((loan) => selectedLoanIds.has(String(loan.id)));
  const layout = getStickerLayout(stickerWidth, stickerHeight, layoutMode);
  const previewPages = paginateStickerLoans(selectedLoans, layout.capacity);
  const currentPreviewPage = Math.min(previewPageIndex, Math.max(0, previewPages.length - 1));
  const pageStickers = previewPages[currentPreviewPage] || [];
  const shopName = receiptSettings?.shopName || EMPTY_SETTINGS.shopName;
  const allVisibleSelected = visibleLoans.length > 0
    && visibleLoans.every((loan) => selectedLoanIds.has(String(loan.id)));

  const chooseMode = (nextMode) => {
    setPreviewPageIndex(0);
    setMode(nextMode);
    setCustomerId("");
    setSelectedLoanIds(nextMode === "all"
      ? new Set(loans.map((loan) => String(loan.id)))
      : new Set());
  };

  const chooseCustomer = (nextCustomerId) => {
    setPreviewPageIndex(0);
    setCustomerId(nextCustomerId);
    setSelectedLoanIds(new Set(
      loans
        .filter((loan) => String(loan.customer_id) === nextCustomerId)
        .map((loan) => String(loan.id))
    ));
  };

  const selectAllVisible = () => {
    setPreviewPageIndex(0);
    setSelectedLoanIds(allVisibleSelected
      ? new Set()
      : new Set(visibleLoans.map((loan) => String(loan.id))));
  };

  const toggleLoan = (loanId) => {
    setPreviewPageIndex(0);
    const key = String(loanId);
    setSelectedLoanIds((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const buildSelectedPrintDocument = (printWindow, autoPrint) => {
    if (!selectedLoans.length) {
      toast.error("Select at least one loan to print.");
      printWindow?.close();
      return false;
    }
    if (!layout.valid) {
      toast.error("The selected sticker size does not fit on an A4 sheet.");
      printWindow?.close();
      return false;
    }
    const markup = createPrintDocument({
      loans: selectedLoans,
      shopName,
      width: Number(stickerWidth),
      height: Number(stickerHeight),
      mode: layoutMode,
      layout,
      autoPrint
    });
    printWindow.document.open();
    printWindow.document.write(markup);
    printWindow.document.close();
    return true;
  };

  const openPrintPreview = (autoPrint) => {
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      toast.error("Allow pop-ups for this site to preview or print stickers.");
      return;
    }
    try {
      buildSelectedPrintDocument(printWindow, autoPrint);
    } catch (error) {
      printWindow.close();
      console.error("Failed to prepare loan sticker preview:", error);
      toast.error("Could not prepare the loan sticker preview.");
    }
  };

  const downloadPdf = async () => {
    if (!selectedLoans.length) {
      toast.error("Select at least one loan to download.");
      return;
    }
    if (!layout.valid) {
      toast.error("The selected sticker size does not fit on an A4 sheet.");
      return;
    }

    setDownloading(true);
    try {
      const pdf = createLoanStickerPdf({
        loans: selectedLoans,
        shopName,
        width: Number(stickerWidth),
        height: Number(stickerHeight),
        mode: layoutMode,
        layout
      });

      const pdfUrl = URL.createObjectURL(pdf.output("blob"));
      const downloadLink = document.createElement("a");
      downloadLink.href = pdfUrl;
      downloadLink.download = "loan-identification-stickers.pdf";
      document.body.appendChild(downloadLink);
      downloadLink.click();
      downloadLink.remove();
      window.setTimeout(() => URL.revokeObjectURL(pdfUrl), 1000);
    } catch (error) {
      console.error("Failed to download loan stickers as PDF:", error);
      toast.error(error.message || "Could not generate the loan sticker PDF.");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      className={inline ? "w-full" : "fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-2 backdrop-blur-sm sm:p-5"}
      role={inline ? undefined : "presentation"}
      onMouseDown={inline ? undefined : (event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <section
        role={inline ? undefined : "dialog"}
        aria-modal={inline ? undefined : "true"}
        aria-labelledby="loan-sticker-title"
        className={`flex ${inline ? "min-h-[70vh] w-full" : "max-h-[96vh] w-full max-w-7xl"} flex-col overflow-hidden rounded-2xl bg-slate-50 shadow-2xl`}
      >
        <header className="flex items-start justify-between gap-4 bg-gradient-to-r from-[#064A41] to-[#087568] px-5 py-4 text-white">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-100">Loan Management</p>
            <h2 id="loan-sticker-title" className="mt-1 text-xl font-extrabold">Loan Identification Sticker Print</h2>
            <p className="mt-1 text-sm text-white/75">Choose loans, review each sticker, then print or download a PDF.</p>
          </div>
          {!inline && (
            <button type="button" onClick={onClose} aria-label="Close sticker printing" className="rounded-lg p-2 text-white/80 transition hover:bg-white/15 hover:text-white">
              <FiX size={20} />
            </button>
          )}
        </header>

        <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto p-4 xl:grid-cols-[minmax(0,0.9fr)_minmax(480px,1.1fr)]">
          <div className="space-y-4">
            <section className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="text-sm font-bold text-slate-800">Choose printing option</h3>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <button type="button" aria-pressed={mode === "customer"} onClick={() => chooseMode("customer")} disabled={loading || Boolean(loadError)}
                  className={`flex items-center gap-3 rounded-xl border p-3 text-left transition ${mode === "customer" ? "border-[#087568] bg-emerald-50 ring-2 ring-emerald-700/10" : "border-slate-200 hover:border-slate-300"}`}>
                  <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-100 text-[#064A41]"><FiUsers size={19} /></span>
                  <span><span className="block text-sm font-bold text-slate-800">Particular Customer</span><span className="mt-0.5 block text-xs text-slate-500">Pick one customer and their loans</span></span>
                </button>
                <button type="button" aria-pressed={mode === "all"} onClick={() => chooseMode("all")} disabled={loading || Boolean(loadError)}
                  className={`flex items-center gap-3 rounded-xl border p-3 text-left transition ${mode === "all" ? "border-[#087568] bg-emerald-50 ring-2 ring-emerald-700/10" : "border-slate-200 hover:border-slate-300"}`}>
                  <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-100 text-[#064A41]"><FiPrinter size={19} /></span>
                  <span><span className="block text-sm font-bold text-slate-800">All Customers</span><span className="mt-0.5 block text-xs text-slate-500">Print stickers for every loan</span></span>
                </button>
              </div>

              {mode === "customer" && (
                <label className="mt-4 block text-sm font-semibold text-slate-700">
                  Customer
                  <select value={customerId} onChange={(event) => chooseCustomer(event.target.value)} disabled={loading || Boolean(loadError)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm outline-none focus:border-[#087568] focus:ring-4 focus:ring-emerald-700/10">
                    <option value="">Select a customer with loans</option>
                    {customers.map((customer) => (
                      <option key={customer.id} value={customer.id}>
                        {customer.name}{customer.code ? ` · ${customer.code}` : ""}{customer.mobile ? ` · ${customer.mobile}` : ""}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-800">Loan records</h3>
                  <p className="mt-0.5 text-xs text-slate-500">{selectedLoans.length} of {visibleLoans.length} selected</p>
                </div>
                <button type="button" onClick={selectAllVisible} disabled={loading || visibleLoans.length === 0}
                  className="rounded-lg border border-emerald-800/20 px-3 py-2 text-xs font-bold text-[#064A41] transition hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-40">
                  {allVisibleSelected ? "Deselect All" : "Select All"}
                </button>
              </div>
              {loading ? (
                <p className="mt-3 rounded-lg bg-slate-50 p-4 text-sm text-slate-500">Loading all loans and shop settings...</p>
              ) : loadError ? (
                <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-4 text-sm text-rose-700">{loadError}</p>
              ) : visibleLoans.length === 0 ? (
                <p className="mt-3 rounded-lg bg-slate-50 p-4 text-sm text-slate-500">
                  {mode === "customer" && !customerId ? "Select a customer to view their loan records." : "No loan records are available for this option."}
                </p>
              ) : (
                <div className="mt-3 max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-100">
                  {visibleLoans.map((loan) => {
                    const id = String(loan.id);
                    return (
                      <label key={id} className="flex cursor-pointer items-start gap-3 px-3 py-2.5 transition hover:bg-emerald-50/60">
                        <input type="checkbox" checked={selectedLoanIds.has(id)} onChange={() => toggleLoan(id)}
                          className="mt-1 h-4 w-4 rounded border-slate-300 text-[#087568] focus:ring-[#087568]" />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                            <span className="text-sm font-bold text-[#064A41]">{loanLabel(loan)}</span>
                            <span className="text-xs font-semibold text-slate-600">{formatStickerAmount(loan.principal_amount)}</span>
                          </span>
                          <span className="mt-0.5 block truncate text-xs text-slate-500">{loan.customer_name || "Customer name unavailable"} · {formatStickerDate(loan.loan_date)}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="text-sm font-bold text-slate-800">Sticker size and paper</h3>
              <div className="mt-3 flex flex-wrap gap-2">
                {[["a4", "A4 sheet"], ["thermal", "Thermal roll"]].map(([value, label]) => (
                  <button key={value} type="button" aria-pressed={layoutMode === value} onClick={() => { setPreviewPageIndex(0); setLayoutMode(value); }}
                    className={`rounded-lg border px-3 py-2 text-sm font-bold transition ${layoutMode === value ? "border-[#087568] bg-emerald-50 text-[#064A41]" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}>
                    {label}
                  </button>
                ))}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <label className="text-xs font-semibold text-slate-600">Width (mm)
                  <input type="number" min="20" max="200" step="1" value={stickerWidth} onChange={(event) => { setPreviewPageIndex(0); setStickerWidth(event.target.value); }}
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 outline-none focus:border-[#087568] focus:ring-4 focus:ring-emerald-700/10" />
                </label>
                <label className="text-xs font-semibold text-slate-600">Height (mm)
                  <input type="number" min="15" max="287" step="1" value={stickerHeight} onChange={(event) => { setPreviewPageIndex(0); setStickerHeight(event.target.value); }}
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 outline-none focus:border-[#087568] focus:ring-4 focus:ring-emerald-700/10" />
                </label>
              </div>
              {layoutMode === "a4" && !layout.valid && (
                <p role="alert" className="mt-2 text-xs font-medium text-rose-700">This sticker size is too large to fit on an A4 sheet.</p>
              )}
              {layout.valid && selectedLoans.length > 0 && (
                <p className="mt-2 text-xs text-slate-500">
                  {layoutMode === "a4" ? `${layout.capacity} stickers per A4 page` : "One sticker per thermal page"} · {previewPages.length} page{previewPages.length === 1 ? "" : "s"}
                </p>
              )}
            </section>
          </div>

          <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-800">Print preview</h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  {pageStickers.length ? `Page ${currentPreviewPage + 1} of ${previewPages.length}` : "Stickers appear here after you select loans"}
                </p>
              </div>
              <div className="flex items-center gap-1">
                <button type="button" aria-label="Previous preview page" onClick={() => setPreviewPageIndex((page) => Math.max(0, page - 1))}
                  disabled={currentPreviewPage <= 0} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 disabled:opacity-40"><FiChevronLeft /></button>
                <button type="button" aria-label="Next preview page" onClick={() => setPreviewPageIndex((page) => Math.min(previewPages.length - 1, page + 1))}
                  disabled={currentPreviewPage >= previewPages.length - 1} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 disabled:opacity-40"><FiChevronRight /></button>
              </div>
            </div>
            {pageStickers.length ? (
              <div className={`mt-4 max-h-[65vh] overflow-auto rounded-lg border border-dashed border-slate-300 bg-slate-100 p-3 ${layoutMode === "a4" ? "min-h-72" : "min-h-40"}`}>
                <div className="flex flex-wrap items-start justify-center gap-2">
                  {pageStickers.map((loan) => (
                    <StickerPreview key={loan.id} loan={loan} shopName={shopName} width={Number(stickerWidth)} height={Number(stickerHeight)} />
                  ))}
                </div>
              </div>
            ) : (
              <div className="mt-4 flex min-h-64 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
                <div>
                  <FiPrinter className="mx-auto text-slate-300" size={32} />
                  <p className="mt-2 text-sm font-semibold text-slate-500">Your sticker preview will appear here.</p>
                  <p className="mt-1 text-xs text-slate-400">Choose a customer or All Customers, then select loans.</p>
                </div>
              </div>
            )}
          </section>
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-4 py-3">
          <p className="text-xs text-slate-500">{selectedLoans.length} sticker{selectedLoans.length === 1 ? "" : "s"} ready · {layoutMode === "a4" ? "A4 sheets" : "Thermal labels"}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => openPrintPreview(false)} disabled={!selectedLoans.length || !layout.valid || loading || Boolean(loadError)}
              className="rounded-lg border border-[#087568] px-3 py-2 text-sm font-bold text-[#064A41] transition hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-40">
              Print Preview
            </button>
            <button type="button" onClick={() => openPrintPreview(true)} disabled={!selectedLoans.length || !layout.valid || loading || Boolean(loadError)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#064A41] px-3 py-2 text-sm font-bold text-white transition hover:bg-[#087568] disabled:cursor-not-allowed disabled:opacity-40">
              <FiPrinter /> Print Selected
            </button>
            <button type="button" onClick={downloadPdf} disabled={!selectedLoans.length || !layout.valid || loading || Boolean(loadError) || downloading}
              className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-3 py-2 text-sm font-bold text-slate-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40">
              <FiDownload /> {downloading ? "Creating PDF..." : "Download PDF"}
            </button>
            {!inline && <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-50">Close</button>}
          </div>
        </footer>
      </section>
    </div>
  );
}
