import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  ChevronDown,
  CircleDollarSign,
  Clipboard,
  FileSpreadsheet,
  FileText,
  FilterX,
  LoaderCircle,
  Search,
  Share2,
  ShieldAlert,
  Wallet
} from "lucide-react";
import { toast } from "react-hot-toast";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { strToU8, zipSync } from "fflate";
import api from "../../api";
import { formatCurrency } from "../../utils/currency";

const TABS = [
  { id: "all-loans", label: "All Loans" },
  { id: "active-loans", label: "Active Loans" },
  { id: "pending-loans", label: "Pending Loans" },
  { id: "overdue-loans", label: "Overdue Loans" },
  { id: "billing", label: "Billing Reports" },
  { id: "completed-loans", label: "Completed Loans" }
];

const EMPTY_FILTERS = { search: "", shop: "", startDate: "", endDate: "", status: "", paymentMethod: "" };
const PAGE_SIZE = 25;

const LOAN_COLUMNS = [
  { key: "loan_number", label: "Loan ID" },
  { key: "customer_name", label: "Customer Name" },
  { key: "customer_mobile", label: "Customer Mobile" },
  { key: "shop", label: "Gold Shop Name" },
  { key: "loan_date", label: "Loan Date", type: "date" },
  { key: "principal_amount", label: "Loan Amount", type: "currency" },
  { key: "interest_amount", label: "Interest Amount", type: "currency" },
  { key: "paid_amount", label: "Paid Amount", type: "currency" },
  { key: "outstanding_amount", label: "Balance Amount", type: "currency" },
  { key: "loan_status", label: "Loan Status" }
];

const REPORT_CONFIG = {
  "all-loans": {
    title: "All Loans",
    description: "Loan balances and recorded customer collections.",
    metrics: [
      ["loan_count", "Total Loans", "count", "FileText"],
      ["loan_amount", "Total Loan Amount", "currency", "Wallet"],
      ["paid_amount", "Total Amount Collected", "currency", "CircleDollarSign"],
      ["outstanding_amount", "Total Outstanding Amount", "currency", "ShieldAlert"]
    ],
    columns: LOAN_COLUMNS
  },
  "active-loans": {
    title: "Active Loans",
    description: "Currently active loans with actual recorded repayments.",
    metrics: [
      ["loan_count", "Active Loan Count", "count", "FileText"],
      ["loan_amount", "Total Active Loan Amount", "currency", "Wallet"],
      ["outstanding_amount", "Total Outstanding Balance", "currency", "ShieldAlert"],
      ["paid_amount", "Total Collection", "currency", "CircleDollarSign"]
    ],
    columns: LOAN_COLUMNS
  },
  "pending-loans": {
    title: "Pending Loans",
    description: "Applications in the existing pending or processing workflow states.",
    metrics: [
      ["loan_count", "Pending Loan Count", "count", "FileText"],
      ["loan_amount", "Pending Loan Amount", "currency", "Wallet"]
    ],
    columns: [
      { key: "loan_number", label: "Loan ID" },
      { key: "customer_name", label: "Customer Name" },
      { key: "customer_mobile", label: "Mobile Number" },
      { key: "shop", label: "Gold Shop Name" },
      { key: "loan_date", label: "Application Date", type: "date" },
      { key: "principal_amount", label: "Loan Amount", type: "currency" },
      { key: "loan_status", label: "Approval Status" }
    ]
  },
  "overdue-loans": {
    title: "Overdue Loans",
    description: "Outstanding loans past their recorded maturity date.",
    metrics: [
      ["loan_count", "Overdue Loan Count", "count", "FileText"],
      ["outstanding_amount", "Total Overdue Amount", "currency", "ShieldAlert"]
    ],
    columns: [
      { key: "customer_name", label: "Customer Name" },
      { key: "customer_mobile", label: "Mobile Number" },
      { key: "loan_number", label: "Loan ID" },
      { key: "due_date", label: "Due Date", type: "date" },
      { key: "overdue_days", label: "Overdue Days", type: "count" },
      { key: "outstanding_amount", label: "Outstanding Amount", type: "currency" },
      { key: "last_payment_date", label: "Last Payment Date", type: "date" }
    ]
  },
  billing: {
    title: "Billing Reports",
    description: "Payment transactions, refunds, and unpaid bill balances.",
    metrics: [
      ["bill_count", "Total Bills", "count", "FileText"],
      ["billing_amount", "Total Billing Amount", "currency", "Wallet"],
      ["payments_received", "Total Payments Received", "currency", "CircleDollarSign"],
      ["pending_payments", "Pending Payments", "currency", "ShieldAlert"]
    ],
    columns: [
      { key: "bill_number", label: "Bill ID" },
      { key: "customer_name", label: "Customer Name" },
      { key: "customer_mobile", label: "Customer Mobile" },
      { key: "shop", label: "Shop Name" },
      { key: "loan", label: "Loan ID" },
      { key: "report_date", label: "Bill / Payment Date", type: "date" },
      { key: "payment_method", label: "Payment Method" },
      { key: "payment_amount", label: "Payment Amount", type: "currency" },
      { key: "payment_status", label: "Payment Status" },
      { key: "transaction_reference", label: "Transaction Reference" }
    ]
  },
  "completed-loans": {
    title: "Completed Loans",
    description: "Loans settled and completed through the recorded gold-release workflow.",
    metrics: [
      ["loan_count", "Completed Loans", "count", "FileText"],
      ["loan_amount", "Total Completed Loan Amount", "currency", "Wallet"],
      ["interest_amount", "Total Interest Collected", "currency", "CircleDollarSign"],
      ["paid_amount", "Total Amount Recovered", "currency", "Check"]
    ],
    columns: [
      { key: "loan_number", label: "Loan ID" },
      { key: "customer_name", label: "Customer Name" },
      { key: "shop", label: "Gold Shop Name" },
      { key: "loan_date", label: "Loan Date", type: "date" },
      { key: "principal_amount", label: "Original Loan Amount", type: "currency" },
      { key: "interest_amount", label: "Total Interest", type: "currency" },
      { key: "paid_amount", label: "Total Paid Amount", type: "currency" },
      { key: "completion_date", label: "Completion Date", type: "date" },
      { key: "final_status", label: "Final Status" }
    ]
  }
};

const ICONS = { FileText, Wallet, CircleDollarSign, ShieldAlert, Check };
const LOAN_STATUS_OPTIONS = ["Active", "Pending", "Processing", "Suspended", "Inactive", "Completed"];
const BILLING_STATUS_OPTIONS = ["Received", "Refunded", "Pending"];
const PAYMENT_METHODS = ["Cash", "UPI", "Card", "Bank Transfer", "Cheque", "Other"];

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value).slice(0, 10) : date.toLocaleDateString("en-IN");
}

function displayValue(value, type) {
  if (type === "currency") return formatCurrency(value);
  if (type === "date") return formatDate(value);
  if (value == null || value === "") return "—";
  return String(value);
}

function reportRowsWithContext(rows, reportType, companyName) {
  return rows.map((row) => ({
    ...row,
    shop: companyName || "—",
    loan: reportType === "billing" ? "—" : row.loan_number,
    final_status: row.release_status === "Released" ? "Completed" : row.loan_status
  }));
}

function reportSummaryText(config, summary, companyName, dateRange) {
  const range = dateRange.startDate || dateRange.endDate
    ? `${dateRange.startDate || "Start"} to ${dateRange.endDate || "End"}`
    : "All dates";
  return [
    `${companyName || "Gold Shop"} — ${config.title}`,
    `Date range: ${range}`,
    ...config.metrics.map(([key, label, type]) => `${label}: ${type === "currency" ? formatCurrency(summary?.[key]) : Number(summary?.[key] || 0).toLocaleString("en-IN")}`)
  ].join("\n");
}

function getTotalsRow(columns, summary) {
  return columns.map((column, index) => {
    if (index === 0) return "TOTAL";
    const keyByColumn = {
      principal_amount: "loan_amount",
      interest_amount: "interest_amount",
      paid_amount: "paid_amount",
      outstanding_amount: "outstanding_amount",
      payment_amount: "payments_received"
    };
    const summaryKey = keyByColumn[column.key];
    return summaryKey ? Number(summary?.[summaryKey] || 0) : "";
  });
}

function exportRows(columns, rows) {
  return rows.map((row) => columns.map((column) => {
    if (column.key === "shop") return row.shop;
    if (column.key === "loan") return row.loan;
    if (column.key === "final_status") return row.final_status;
    return row[column.key] ?? "";
  }));
}

function xmlEscape(value) {
  return String(value ?? "").replace(/[<>&'"]/g, (character) => ({
    "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", "\"": "&quot;"
  })[character]);
}

function excelColumn(index) {
  let number = index + 1;
  let name = "";
  while (number > 0) {
    const remainder = (number - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    number = Math.floor((number - 1) / 26);
  }
  return name;
}

function excelDateSerial(value) {
  if (!value) return "";
  const [year, month, day] = String(value).slice(0, 10).split("-").map(Number);
  if (!year || !month || !day) return "";
  return (Date.UTC(year, month - 1, day) - Date.UTC(1899, 11, 30)) / 86400000;
}

function excelCellXml(cell, reference) {
  const style = cell.style == null ? "" : ` s="${cell.style}"`;
  if (cell.value == null || cell.value === "") return `<c r="${reference}"${style}/>`;
  if (typeof cell.value === "number" && Number.isFinite(cell.value)) {
    return `<c r="${reference}"${style}><v>${cell.value}</v></c>`;
  }
  return `<c r="${reference}" t="inlineStr"${style}><is><t xml:space="preserve">${xmlEscape(cell.value)}</t></is></c>`;
}

function worksheetXml(rows, widths, options = {}) {
  const lastColumn = excelColumn(Math.max(0, widths.length - 1));
  const rowXml = rows.map((row, rowIndex) => {
    const cells = row.map((cell, columnIndex) => excelCellXml(cell, `${excelColumn(columnIndex)}${rowIndex + 1}`)).join("");
    return `<row r="${rowIndex + 1}">${cells}</row>`;
  }).join("");
  const columns = widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join("");
  const views = options.freeze ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : "";
  const autoFilter = options.autoFilter ? `<autoFilter ref="A1:${lastColumn}${options.autoFilter}"/>` : "";
  const merge = options.merge ? `<mergeCells count="1"><mergeCell ref="${options.merge}"/></mergeCells>` : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
${views}<sheetFormatPr defaultRowHeight="18"/><cols>${columns}</cols><sheetData>${rowXml}</sheetData>${autoFilter}${merge}<pageMargins left="0.3" right="0.3" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup orientation="landscape" paperSize="9"/></worksheet>`;
}

function createExcelFile(config, rows, summary, companyName, dateRange) {
  const generated = new Date();
  const generatedExcelDate = (generated.getTime() - Date.UTC(1899, 11, 30)) / 86400000;
  const dateRangeLabel = dateRange.startDate || dateRange.endDate
    ? `${dateRange.startDate || "—"} to ${dateRange.endDate || "—"}`
    : "All dates";
  const summaryRows = [
    [{ value: `${companyName || "Gold Shop"} — ${config.title}`, style: 3 }],
    [{ value: "Generated" }, { value: generatedExcelDate, style: 5 }],
    [{ value: "Date Range" }, { value: dateRangeLabel }],
    [],
    [{ value: "Summary Metric", style: 3 }, { value: "Value", style: 3 }]
  ];
  for (const [key, label, type] of config.metrics) {
    summaryRows.push([
      { value: label },
      { value: Number(summary?.[key] || 0), style: type === "currency" ? 6 : 7 }
    ]);
  }
  const detailRows = [
    config.columns.map((column) => ({ value: column.label, style: 3 }))
  ];
  for (const row of rows) {
    detailRows.push(config.columns.map((column) => {
      let value;
      if (column.key === "shop") value = row.shop;
      else if (column.key === "loan") value = row.loan;
      else if (column.key === "final_status") value = row.final_status;
      else value = row[column.key] ?? "";
      if (column.type === "date") {
        return { value: excelDateSerial(value), style: 2 };
      }
      if (column.type === "currency" || column.type === "count") {
        const numeric = Number(value);
        return { value: Number.isFinite(numeric) ? numeric : "", style: column.type === "currency" ? 1 : 7 };
      }
      return { value };
    }));
  }
  detailRows.push(getTotalsRow(config.columns, summary).map((value, index) => {
    const type = config.columns[index].type;
    return { value, style: type === "currency" ? 6 : type === "count" ? 8 : 4 };
  }));
  const filterEnd = Math.max(1, detailRows.length - 1);
  const columnWidths = config.columns.map((column) => Math.max(14, Math.min(30, column.label.length + 5)));
  const workbook = {
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Summary" sheetId="1" r:id="rId1"/><sheet name="Report Data" sheetId="2" r:id="rId2"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`),
    "xl/styles.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;₹&quot;#,##0.00"/><numFmt numFmtId="165" formatCode="dd-mmm-yyyy"/><numFmt numFmtId="166" formatCode="dd-mmm-yyyy hh:mm"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="12"/><name val="Calibri"/></font><font><b/><color rgb="FF123B32"/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF123B32"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE0EFE6"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFD7E3DC"/></left><right style="thin"><color rgb="FFD7E3DC"/></right><top style="thin"><color rgb="FFD7E3DC"/></top><bottom style="thin"><color rgb="FFD7E3DC"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="9"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/><xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="3" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`),
    "xl/worksheets/sheet1.xml": strToU8(worksheetXml(summaryRows, [34, 28, 18], { merge: "A1:C1" })),
    "xl/worksheets/sheet2.xml": strToU8(worksheetXml(detailRows, columnWidths, { freeze: true, autoFilter: filterEnd }))
  };
  return zipSync(workbook, { level: 6 });
}

function downloadExcel(config, rows, summary, companyName, dateRange) {
  const bytes = createExcelFile(config, rows, summary, companyName, dateRange);
  const file = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${config.title.toLowerCase().replaceAll(" ", "-")}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function pdfCurrency(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? `INR ${amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—";
}

function buildPdf(config, rows, summary, companyName, dateRange) {
  const document = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const generated = new Date();
  const range = dateRange.startDate || dateRange.endDate
    ? `${dateRange.startDate || "—"} to ${dateRange.endDate || "—"}`
    : "All dates";
  document.setFont("helvetica", "bold");
  document.setFontSize(18);
  document.setTextColor(16, 86, 65);
  document.text(companyName || "Gold Shop", 14, 17);
  document.setFontSize(13);
  document.setTextColor(28, 48, 41);
  document.text(config.title, 14, 25);
  document.setFont("helvetica", "normal");
  document.setFontSize(8);
  document.setTextColor(90, 105, 99);
  document.text(`Date range: ${range}   |   Generated: ${generated.toLocaleString("en-IN")}`, 14, 31);

  const summaryText = config.metrics.map(([key, label, type]) =>
    `${label}: ${type === "currency" ? pdfCurrency(summary?.[key]) : Number(summary?.[key] || 0).toLocaleString("en-IN")}`
  );
  document.setFontSize(8);
  document.setTextColor(28, 48, 41);
  document.text(summaryText.join("   ·   "), 14, 38, { maxWidth: 268 });

  const tableRows = exportRows(config.columns, rows).map((row, rowIndex) => row.map((value, columnIndex) => {
    const column = config.columns[columnIndex];
    if (column.type === "currency" && typeof value === "number") return pdfCurrency(value);
    if (column.type === "date") return formatDate(value);
    if (rowIndex === 0 && value) return String(value);
    return value == null ? "—" : String(value);
  }));
  const totalRow = getTotalsRow(config.columns, summary).map((value, index) => {
    const column = config.columns[index];
    return column.type === "currency" && typeof value === "number" ? pdfCurrency(value) : value;
  });
  autoTable(document, {
    startY: 43,
    head: [config.columns.map((column) => column.label)],
    body: [...tableRows, totalRow],
    theme: "grid",
    styles: { fontSize: 7, cellPadding: 2, overflow: "linebreak", textColor: [34, 49, 43] },
    headStyles: { fillColor: [18, 74, 57], textColor: 255, fontStyle: "bold" },
    alternateRowStyles: { fillColor: [244, 249, 246] },
    didParseCell(data) {
      if (data.section === "body" && data.row.index === tableRows.length) {
        data.cell.styles.fillColor = [224, 239, 230];
        data.cell.styles.fontStyle = "bold";
      }
    },
    margin: { left: 14, right: 14, top: 14, bottom: 17 },
  });
  const pageCount = document.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    document.setPage(page);
    const pageHeight = document.internal.pageSize.getHeight();
    document.setFontSize(8);
    document.setTextColor(100, 116, 108);
    document.text(`${companyName || "Gold Shop"} · Confidential report`, 14, pageHeight - 8);
    document.text(`Page ${page} of ${pageCount}`, document.internal.pageSize.getWidth() - 14, pageHeight - 8, { align: "right" });
  }
  return document;
}

function ReportSkeleton() {
  return (
    <div aria-label="Loading report" className="space-y-4">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {[1, 2, 3, 4].map((item) => <div key={item} className="h-28 animate-pulse rounded-xl bg-emerald-50" />)}
      </div>
      <div className="h-72 animate-pulse rounded-xl bg-slate-100" />
    </div>
  );
}

export default function Reports() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState("all-loans");
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retryKey, setRetryKey] = useState(0);
  const [sharing, setSharing] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const config = REPORT_CONFIG[activeTab];

  const requestParams = useMemo(() => ({
    type: activeTab,
    page,
    limit: PAGE_SIZE,
    ...filters,
    startDate: filters.startDate && filters.endDate ? filters.startDate : "",
    endDate: filters.startDate && filters.endDate ? filters.endDate : ""
  }), [activeTab, page, filters]);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const { data } = await api.get("/reports", { params: requestParams, signal: controller.signal });
        if (!Array.isArray(data.rows) || !data.summary || !data.pagination) {
          throw new Error("The reports service returned an invalid response.");
        }
        setReport(data);
      } catch (requestError) {
        if (requestError.name === "CanceledError") return;
        console.error("Could not load reports:", requestError);
        setError(requestError.response?.data?.message || requestError.message || "Reports could not be loaded.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 180);
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [requestParams, retryKey]);

  const rows = useMemo(
    () => reportRowsWithContext(report?.rows || [], activeTab, report?.companyName),
    [report, activeTab]
  );

  const updateFilter = (key, value) => {
    setPage(1);
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const updateDate = (key, value) => {
    setPage(1);
    setFilters((current) => {
      const next = { ...current, [key]: value };
      const otherKey = key === "startDate" ? "endDate" : "startDate";
      if (!value) next[otherKey] = "";
      else if (!current[otherKey]) next[otherKey] = value;
      return next;
    });
  };

  const changeTab = (tab) => {
    if (tab !== activeTab) {
      setFilters((current) => ({ ...current, status: "", paymentMethod: "" }));
    }
    setActiveTab(tab);
    setPage(1);
  };

  const loadAllFilteredRows = useCallback(async () => {
    const first = await api.get("/reports", { params: { ...requestParams, page: 1, limit: 100 } });
    const allRows = [...first.data.rows];
    const totalPages = Number(first.data.pagination?.totalPages) || 1;
    for (let currentPage = 2; currentPage <= totalPages; currentPage += 1) {
      const { data } = await api.get("/reports", {
        params: { ...requestParams, page: currentPage, limit: 100 }
      });
      allRows.push(...data.rows);
    }
    return { rows: reportRowsWithContext(allRows, activeTab, first.data.companyName), data: first.data };
  }, [activeTab, requestParams]);

  const exportReport = async (format) => {
    if (!report || loading) return;
    setExporting(true);
    try {
      const { rows: allRows, data } = await loadAllFilteredRows();
      if (format === "xlsx") {
        downloadExcel(config, allRows, data.summary, data.companyName, filters);
        toast.success("Excel report downloaded.");
      } else {
        const pdf = buildPdf(config, allRows, data.summary, data.companyName, filters);
        pdf.save(`${activeTab}-report.pdf`);
        toast.success("PDF report downloaded.");
      }
    } catch (exportError) {
      console.error(`Could not export ${format} report:`, exportError);
      toast.error(exportError.response?.data?.message || "The report could not be exported.");
    } finally {
      setExporting(false);
    }
  };

  const handleShare = async () => {
    if (!report || loading) return;
    setSharing(true);
    try {
      const { rows: allRows, data } = await loadAllFilteredRows();
      const pdf = buildPdf(config, allRows, data.summary, data.companyName, filters);
      const summaryText = reportSummaryText(config, data.summary, data.companyName, filters);
      const file = new File([pdf.output("blob")], `${activeTab}-report.pdf`, { type: "application/pdf" });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ title: config.title, text: summaryText, files: [file] });
        toast.success("Report shared.");
        setShareOpen(false);
      } else {
        setShareOpen(true);
      }
    } catch (shareError) {
      if (shareError.name !== "AbortError") {
        console.error("Could not share report:", shareError);
        toast.error(shareError.response?.data?.message || "The report could not be shared.");
      }
    } finally {
      setSharing(false);
    }
  };

  const copySummary = async () => {
    try {
      await navigator.clipboard.writeText(reportSummaryText(config, report?.summary, report?.companyName, filters));
      toast.success("Report summary copied.");
      setShareOpen(false);
    } catch (copyError) {
      console.error("Could not copy report summary:", copyError);
      toast.error("Could not copy the report summary.");
    }
  };

  const shareSummary = () => reportSummaryText(config, report?.summary, report?.companyName, filters);

  const openRow = (row) => {
    if (activeTab === "billing") {
      navigate(`/admin/billings?billId=${encodeURIComponent(row.bill_id)}`);
      return;
    }
    navigate(`/admin/loans/details/${row.id}`);
  };

  const clearFilters = () => {
    setFilters(EMPTY_FILTERS);
    setPage(1);
  };

  const metrics = config.metrics;
  const hasFilters = Object.entries(filters).some(([, value]) => value !== "");

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-5 pb-8">
      <header className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <p className="mb-1 text-xs font-bold uppercase tracking-[0.16em] text-emerald-800">Financial reporting</p>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">Reports</h1>
          <p className="mt-1 text-sm text-slate-500">{config.description}</p>
          <p className="mt-2 text-xs font-semibold text-emerald-900">{report?.companyName || "Gold Shop"} · Live records</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => exportReport("xlsx")} disabled={!report || loading || exporting} className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-800 px-3 text-sm font-bold text-white transition hover:bg-emerald-900 disabled:cursor-not-allowed disabled:opacity-50">
            {exporting ? <LoaderCircle className="animate-spin" size={16} /> : <FileSpreadsheet size={16} />} Excel
          </button>
          <button type="button" onClick={() => exportReport("pdf")} disabled={!report || loading || exporting} className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#123b32] px-3 text-sm font-bold text-white transition hover:bg-[#0b2f28] disabled:cursor-not-allowed disabled:opacity-50">
            <FileText size={16} /> PDF
          </button>
          <button type="button" onClick={handleShare} disabled={!report || loading || sharing} className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50">
            {sharing ? <LoaderCircle className="animate-spin" size={16} /> : <Share2 size={16} />} Share
          </button>
        </div>
      </header>

      <nav aria-label="Report tabs" role="tablist" className="flex gap-1 overflow-x-auto rounded-xl border border-emerald-100 bg-white p-1.5 shadow-sm">
        {TABS.map((tab) => (
          <button key={tab.id} id={`report-tab-${tab.id}`} type="button" role="tab" aria-selected={activeTab === tab.id} aria-controls="report-panel" onClick={() => changeTab(tab.id)} className={`shrink-0 rounded-lg px-3 py-2.5 text-xs font-bold transition sm:px-4 sm:text-sm ${activeTab === tab.id ? "bg-[#123b32] text-white shadow-sm" : "text-slate-600 hover:bg-emerald-50 hover:text-emerald-900"}`}>
            {tab.label}
          </button>
        ))}
      </nav>

      <section aria-label="Report filters" className="grid gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:grid-cols-2 xl:grid-cols-6">
        <label className="relative sm:col-span-2 xl:col-span-2">
          <span className="sr-only">Search customer name, mobile, or loan ID</span>
          <Search aria-hidden="true" size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={filters.search} onChange={(event) => updateFilter("search", event.target.value)} placeholder="Customer, mobile, loan or bill ID" className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm outline-none transition focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100" />
        </label>
        <label>
          <span className="sr-only">Gold shop</span>
          <select value={filters.shop} onChange={(event) => updateFilter("shop", event.target.value)} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100">
            <option value="">All Gold Shops</option>
            {(report?.shops || []).map((shop) => <option key={shop} value={shop}>{shop}</option>)}
          </select>
        </label>
        <label className="relative">
          <span className="sr-only">Start date</span>
          <CalendarDays aria-hidden="true" size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input type="date" value={filters.startDate} max={filters.endDate || undefined} onChange={(event) => updateDate("startDate", event.target.value)} className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-2 text-xs text-slate-700 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100" />
        </label>
        <label className="relative">
          <span className="sr-only">End date</span>
          <CalendarDays aria-hidden="true" size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input type="date" value={filters.endDate} min={filters.startDate || undefined} onChange={(event) => updateDate("endDate", event.target.value)} className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-2 text-xs text-slate-700 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100" />
        </label>
        <div className="flex gap-2 sm:col-span-2 xl:col-span-6">
          {activeTab !== "billing" && (
            <label className="min-w-0 flex-1">
              <span className="sr-only">Loan status</span>
              <select value={filters.status} onChange={(event) => updateFilter("status", event.target.value)} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100">
                <option value="">All statuses</option>
                {LOAN_STATUS_OPTIONS.map((status) => <option key={status} value={status}>{status}</option>)}
              </select>
            </label>
          )}
          {activeTab === "billing" && (
            <>
              <label className="min-w-0 flex-1">
                <span className="sr-only">Payment status</span>
                <select value={filters.status} onChange={(event) => updateFilter("status", event.target.value)} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100">
                  <option value="">All payment statuses</option>
                  {BILLING_STATUS_OPTIONS.map((status) => <option key={status} value={status}>{status}</option>)}
                </select>
              </label>
              <label className="min-w-0 flex-1">
                <span className="sr-only">Payment method</span>
                <select value={filters.paymentMethod} onChange={(event) => updateFilter("paymentMethod", event.target.value)} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100">
                  <option value="">All payment methods</option>
                  {PAYMENT_METHODS.map((method) => <option key={method} value={method}>{method}</option>)}
                </select>
              </label>
            </>
          )}
          {hasFilters && (
            <button type="button" onClick={clearFilters} className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-bold text-slate-600 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700">
              <FilterX size={15} /> Clear Filters
            </button>
          )}
        </div>
      </section>

      <div id="report-panel" role="tabpanel" aria-labelledby={`report-tab-${activeTab}`} className="space-y-5">
        {error ? (
          <section role="alert" className="rounded-xl border border-rose-200 bg-white p-8 text-center shadow-sm">
            <p className="font-bold text-slate-800">This report could not be loaded.</p>
            <p className="mt-1 text-sm text-rose-700">{error}</p>
            <button type="button" onClick={() => setRetryKey((current) => current + 1)} className="mt-4 rounded-lg bg-emerald-800 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-900">Try again</button>
          </section>
        ) : loading && !report ? <ReportSkeleton /> : (
          <>
            <section aria-label={`${config.title} summary`} className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${metrics.length === 4 ? "xl:grid-cols-4" : "xl:grid-cols-2"}`}>
              {metrics.map(([key, label, type, iconName], index) => {
                const Icon = ICONS[iconName] || Wallet;
                const value = Number(report?.summary?.[key] || 0);
                return (
                  <button key={key} type="button" onClick={() => document.getElementById("report-table")?.scrollIntoView({ behavior: "smooth", block: "start" })} className="group flex min-h-28 items-center gap-3 rounded-xl border border-emerald-100 bg-white p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-emerald-300 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-emerald-700/30">
                    <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${index % 2 ? "bg-emerald-50 text-emerald-800" : "bg-[#123b32] text-white"}`}><Icon size={20} /></span>
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-semibold text-slate-500">{label}</span>
                      <span className="mt-1 block truncate text-xl font-extrabold tabular-nums text-slate-900">{type === "currency" ? formatCurrency(value) : value.toLocaleString("en-IN")}</span>
                    </span>
                  </button>
                );
              })}
            </section>

            <section id="report-table" className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 sm:px-5">
                <div>
                  <h2 className="font-bold text-slate-900">{config.title} report</h2>
                  <p className="mt-0.5 text-xs text-slate-500">{report?.pagination?.total || 0} matching records</p>
                </div>
                {loading && <span className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-800"><LoaderCircle className="animate-spin" size={14} /> Updating</span>}
              </div>
              {loading ? <ReportSkeleton /> : rows.length === 0 ? (
                <div className="flex min-h-64 flex-col items-center justify-center px-5 text-center">
                  <span className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-800"><FileText size={22} /></span>
                  <p className="mt-3 font-bold text-slate-800">No matching records</p>
                  <p className="mt-1 text-sm text-slate-500">Adjust or clear the filters to see available report data.</p>
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="min-w-full whitespace-nowrap text-left text-xs">
                      <thead className="bg-[#f3f8f5] text-[10px] uppercase tracking-wide text-emerald-950 sm:text-[11px]">
                        <tr>{config.columns.map((column) => <th key={column.key} scope="col" className="px-3 py-3 font-extrabold">{column.label}</th>)}<th scope="col" className="px-3 py-3 font-extrabold">Actions</th></tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {rows.map((row) => (
                          <tr key={`${row.bill_id || row.id}-${row.transaction_id || row.payment_status || "loan"}`} onClick={() => openRow(row)} onKeyDown={(event) => { if (event.key === "Enter") openRow(row); }} tabIndex={0} className="cursor-pointer text-slate-700 transition hover:bg-emerald-50/60 focus:bg-emerald-50 focus:outline-none">
                            {config.columns.map((column) => {
                              let value = column.key === "final_status" ? row.final_status : row[column.key];
                              if (column.key === "shop") value = report?.companyName;
                              if (column.key === "loan") value = "—";
                              const statusCell = ["loan_status", "payment_status", "release_status", "final_status"].includes(column.key);
                              if (statusCell) {
                                value = column.key === "final_status" ? row.final_status : value;
                                return <td key={column.key} className="px-3 py-3"><span className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-bold ${String(value).toLowerCase().includes("overdue") || value === "Refunded" ? "bg-rose-50 text-rose-700" : value === "Completed" || value === "Released" || value === "Received" ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>{value || "—"}</span></td>;
                              }
                              return <td key={column.key} className={`px-3 py-3 ${column.type === "currency" ? "font-bold tabular-nums text-slate-900" : ""}`}>{displayValue(value, column.type)}</td>;
                            })}
                            <td className="px-3 py-3">
                              <button type="button" onClick={(event) => { event.stopPropagation(); openRow(row); }} className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 font-bold text-emerald-800 hover:bg-emerald-100">
                                View <ArrowRight size={13} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3">
                    <p className="text-xs text-slate-500">Page {report.pagination.page} of {report.pagination.totalPages}</p>
                    <div className="flex items-center gap-2">
                      <button type="button" disabled={page <= 1 || loading} onClick={() => setPage((current) => Math.max(1, current - 1))} className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40"><ArrowLeft size={14} /> Previous</button>
                      <button type="button" disabled={page >= report.pagination.totalPages || loading} onClick={() => setPage((current) => current + 1)} className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40">Next <ArrowRight size={14} /></button>
                    </div>
                  </footer>
                </>
              )}
            </section>
          </>
        )}
      </div>

      {shareOpen && (
        <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShareOpen(false); }} className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/50 p-4">
          <section role="dialog" aria-modal="true" aria-labelledby="share-report-title" className="w-full max-w-md rounded-xl bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div><h2 id="share-report-title" className="font-extrabold text-slate-900">Share report</h2><p className="mt-1 text-sm text-slate-500">Choose a sharing option for the current filtered report.</p></div>
              <button type="button" onClick={() => setShareOpen(false)} aria-label="Close sharing options" className="rounded-md p-1 text-slate-500 hover:bg-slate-100"><ChevronDown size={18} /></button>
            </div>
            <div className="mt-4 grid gap-2">
              <button type="button" onClick={() => exportReport("pdf")} className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-3 text-left text-sm font-bold text-slate-800 hover:bg-slate-50"><ArrowDownToLine size={17} className="text-emerald-800" /> Download PDF to share manually</button>
              <a href={`https://wa.me/?text=${encodeURIComponent(shareSummary())}`} target="_blank" rel="noreferrer" onClick={() => setShareOpen(false)} className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-3 text-sm font-bold text-slate-800 hover:bg-slate-50"><Share2 size={17} className="text-emerald-800" /> Continue in WhatsApp</a>
              <a href={`mailto:?subject=${encodeURIComponent(`${report?.companyName || "Gold Shop"} — ${config.title}`)}&body=${encodeURIComponent(shareSummary())}`} onClick={() => setShareOpen(false)} className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-3 text-sm font-bold text-slate-800 hover:bg-slate-50"><FileText size={17} className="text-emerald-800" /> Compose email summary</a>
              <button type="button" onClick={copySummary} className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-3 text-left text-sm font-bold text-slate-800 hover:bg-slate-50"><Clipboard size={17} className="text-emerald-800" /> Copy report summary</button>
            </div>
            <p className="mt-3 text-xs leading-5 text-slate-500">WhatsApp and email open a draft with the summary. Download the PDF to attach and share the full report.</p>
          </section>
        </div>
      )}
    </div>
  );
}
