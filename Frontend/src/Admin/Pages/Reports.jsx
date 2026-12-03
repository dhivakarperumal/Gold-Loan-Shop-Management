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
import { Bar } from "react-chartjs-2";
import {
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  Tooltip
} from "chart.js";
import api from "../../api";
import { formatCurrency, roundCurrency } from "../../utils/currency";

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend);

const TABS = [
  { id: "all-loans", label: "All Loans" },
  { id: "active-loans", label: "Active Loans" },
  { id: "pending-loans", label: "Pending Loans" },
  { id: "overdue-loans", label: "Overdue Loans" },
  { id: "billing", label: "Billing Reports" },
  { id: "dealers", label: "Dealers" },
  { id: "completed-loans", label: "Completed Loans" }
];

const EMPTY_FILTERS = { search: "", shop: "", startDate: "", endDate: "", status: "", paymentMethod: "" };
const PAGE_SIZE = 25;

const LOAN_COLUMNS = [
  { key: "loan_number", label: "Loan ID" },
  { key: "customer_name", label: "Customer Name" },
  { key: "customer_mobile", label: "Mobile No" },
  { key: "loan_date", label: "Loan Date", type: "date" },
  { key: "principal_amount", label: "Loan Amount", type: "currency" },
  { key: "interest_amount", label: "Interest Amount", type: "currency" },
  { key: "paid_amount", label: "Paid Amount", type: "currency" },
  { key: "loan_status", label: "Status" }
];

const ALL_LOAN_EXPORT_COLUMNS = [
  { key: "id", label: "Loan Record ID" },
  { key: "loan_number", label: "Loan Number" },
  { key: "gold_pledge_number", label: "Gold Pledge Number" },
  { key: "customer_id", label: "Customer Record ID" },
  { key: "customer_name", label: "Customer Name" },
  { key: "customer_mobile", label: "Customer Mobile" },
  { key: "shop", label: "Gold Shop Name" },
  { key: "jewellery_type", label: "Jewellery Type" },
  { key: "metal_type", label: "Metal Type" },
  { key: "gold_purity", label: "Gold Purity" },
  { key: "gross_weight", label: "Gross Weight", type: "number" },
  { key: "stone_weight", label: "Stone Weight", type: "number" },
  { key: "net_gold_weight", label: "Net Gold Weight", type: "number" },
  { key: "gold_valuation", label: "Gold Valuation", type: "currency" },
  { key: "gold_rate_per_gram", label: "Gold Rate", type: "currency" },
  { key: "rate_unit", label: "Rate Unit" },
  { key: "gold_rate_date", label: "Gold Rate Date", type: "date" },
  { key: "principal_amount", label: "Loan Amount", type: "currency" },
  { key: "outstanding_principal", label: "Outstanding Principal", type: "currency" },
  { key: "paid_amount", label: "Total Amount Paid", type: "currency" },
  { key: "principal_paid", label: "Principal Repaid", type: "currency" },
  { key: "interest_amount", label: "Interest Paid", type: "currency" },
  { key: "late_payment_fee", label: "Late Payment Fees Paid", type: "currency" },
  { key: "outstanding_amount", label: "Current Balance Due", type: "currency" },
  { key: "last_payment_date", label: "Last Payment Date", type: "date" },
  { key: "interest_type", label: "Interest Type" },
  { key: "interest_rate", label: "Interest Rate (%)", type: "number" },
  { key: "fixed_interest_amount", label: "Fixed Interest Amount", type: "currency" },
  { key: "interest_frequency", label: "Interest Frequency" },
  { key: "custom_period_days", label: "Custom Interest Period (Days)", type: "count" },
  { key: "interest_calculation_start_date", label: "Interest Start Date", type: "date" },
  { key: "compounding_frequency", label: "Compounding Frequency" },
  { key: "day_count_convention", label: "Day Count Convention" },
  { key: "grace_period_days", label: "Grace Period (Days)", type: "count" },
  { key: "late_payment_interest_rate", label: "Late Interest Rate (%)", type: "number" },
  { key: "interest_free_days", label: "Interest-Free Days", type: "count" },
  { key: "minimum_interest_amount", label: "Minimum Interest", type: "currency" },
  { key: "maximum_interest_amount", label: "Maximum Interest", type: "currency" },
  { key: "processing_fee", label: "Processing Fee", type: "currency" },
  { key: "other_charges", label: "Other Charges", type: "currency" },
  { key: "loan_date", label: "Loan Date", type: "date" },
  { key: "maturity_date", label: "Maturity Date", type: "date" },
  { key: "overdue_days", label: "Overdue Days", type: "count" },
  { key: "payment_frequency", label: "Payment Frequency" },
  { key: "loan_status", label: "Loan Status" },
  { key: "release_status", label: "Release Status" },
  { key: "gold_released_at", label: "Gold Released At", type: "datetime" },
  { key: "gold_released_to", label: "Gold Released To" },
  { key: "notes", label: "Notes" },
  { key: "created_at", label: "Record Created At", type: "datetime" },
  { key: "updated_at", label: "Record Updated At", type: "datetime" }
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
    exportColumns: ALL_LOAN_EXPORT_COLUMNS,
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
      { key: "bill_id", label: "Bill Record ID" },
      { key: "bill_number", label: "Invoice / Bill Number" },
      { key: "customer_name", label: "Customer Name" },
      { key: "customer_mobile", label: "Customer Mobile" },
      { key: "shop", label: "Shop Name" },
      { key: "loan", label: "Loan ID" },
      { key: "report_date", label: "Bill / Payment Date", type: "date" },
      { key: "payment_method", label: "Payment Method" },
      { key: "payment_amount", label: "Payment Amount", type: "currency" },
      { key: "payment_status", label: "Payment Status" },
      { key: "transaction_reference", label: "Transaction Reference" },
      { key: "total_amount", label: "Total Bill Amount", type: "currency" },
      { key: "paid_amount", label: "Paid Amount", type: "currency" },
      { key: "balance_due", label: "Balance Due", type: "currency" }
    ]
  },
  dealers: {
    title: "Dealer Reports",
    description: "Dealer account balances, purchases, payments, and overdue invoices.",
    metrics: [
      ["dealer_count", "Total Dealers", "count", "FileText"],
      ["active_count", "Active Dealers", "count", "Check"],
      ["payable_balance", "Total Payables", "currency", "Wallet"],
      ["overdue_amount", "Overdue Invoices", "currency", "ShieldAlert"]
    ],
    columns: [
      { key: "dealer_code", label: "Dealer Code" },
      { key: "name", label: "Dealer Name" },
      { key: "category_name", label: "Category" },
      { key: "contact_person", label: "Contact Person" },
      { key: "phone", label: "Phone" },
      { key: "status", label: "Status" },
      { key: "credit_limit", label: "Credit Limit", type: "currency" },
      { key: "payable_balance", label: "Payable Balance", type: "currency" },
      { key: "receivable_balance", label: "Receivable Balance", type: "currency" },
      { key: "purchase_count", label: "Invoices", type: "count" },
      { key: "purchase_total", label: "Purchases", type: "currency" },
      { key: "payment_total", label: "Payments", type: "currency" },
      { key: "outstanding_amount", label: "Outstanding", type: "currency" },
      { key: "overdue_amount", label: "Overdue", type: "currency" }
    ],
    exportColumns: [
      { key: "dealer_code", label: "Dealer Code" },
      { key: "name", label: "Dealer Name" },
      { key: "category_name", label: "Category" },
      { key: "contact_person", label: "Contact Person" },
      { key: "phone", label: "Phone" },
      { key: "alternate_phone", label: "Alternate Phone" },
      { key: "email", label: "Email" },
      { key: "gstin", label: "GSTIN" },
      { key: "status", label: "Status" },
      { key: "opening_balance_side", label: "Opening Balance Side" },
      { key: "credit_limit", label: "Credit Limit", type: "currency" },
      { key: "payment_terms_days", label: "Payment Terms (Days)", type: "count" },
      { key: "payable_balance", label: "Payable Balance", type: "currency" },
      { key: "receivable_balance", label: "Receivable Balance", type: "currency" },
      { key: "purchase_count", label: "Invoice Count", type: "count" },
      { key: "purchase_total", label: "Purchase Total", type: "currency" },
      { key: "payment_count", label: "Payment Count", type: "count" },
      { key: "payment_total", label: "Payment Total", type: "currency" },
      { key: "outstanding_amount", label: "Outstanding Amount", type: "currency" },
      { key: "overdue_invoice_count", label: "Overdue Invoice Count", type: "count" },
      { key: "overdue_amount", label: "Overdue Amount", type: "currency" },
      { key: "last_purchase_date", label: "Last Purchase Date", type: "date" },
      { key: "last_payment_date", label: "Last Payment Date", type: "date" },
      { key: "notes", label: "Notes" },
      { key: "created_at", label: "Dealer Created", type: "date" },
      { key: "updated_at", label: "Last Updated", type: "date" }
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
const DEALER_STATUS_OPTIONS = ["Active", "Inactive", "On Hold"];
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

function metricChartData(metrics, summary, colors) {
  return {
    labels: metrics.map(([, label]) => label),
    datasets: [{
      data: metrics.map(([key]) => Number(summary?.[key] || 0)),
      backgroundColor: metrics.map((_, index) => colors[index % colors.length]),
      borderRadius: 6,
      borderSkipped: false
    }]
  };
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
      principal_paid: "principal_paid",
      late_payment_fee: "late_payment_fee",
      outstanding_amount: "outstanding_amount",
      payment_amount: "payments_received",
      payable_balance: "payable_balance",
      receivable_balance: "receivable_balance",
      purchase_count: "purchase_count",
      purchase_total: "purchase_total",
      payment_count: "payment_count",
      payment_total: "payment_total",
      overdue_invoice_count: "overdue_invoice_count",
      overdue_amount: "overdue_amount"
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

function excelDateTimeSerial(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : (date.getTime() - Date.UTC(1899, 11, 30)) / 86400000;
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
  const columns = config.exportColumns || config.columns;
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
    columns.map((column) => ({ value: column.label, style: 3 }))
  ];
  for (const row of rows) {
    detailRows.push(columns.map((column) => {
      let value;
      if (column.key === "shop") value = row.shop;
      else if (column.key === "loan") value = row.loan;
      else if (column.key === "final_status") value = row.final_status;
      else value = row[column.key] ?? "";
      if (value == null || value === "") {
        return { value: "", style: column.type === "currency" ? 1 : column.type === "number" ? 9 : 0 };
      }
      if (column.type === "date") {
        return { value: excelDateSerial(value), style: 2 };
      }
      if (column.type === "datetime") {
        return { value: excelDateTimeSerial(value), style: 5 };
      }
      if (column.type === "currency" || column.type === "count" || column.type === "number") {
        const numeric = Number(value);
        const style = column.type === "currency" ? 1 : column.type === "number" ? 9 : 7;
        return { value: Number.isFinite(numeric) ? numeric : "", style };
      }
      return { value };
    }));
  }
  detailRows.push(getTotalsRow(columns, summary).map((value, index) => {
    const type = columns[index].type;
    return { value, style: type === "currency" ? 6 : type === "count" ? 8 : type === "number" ? 9 : 4 };
  }));
  const filterEnd = Math.max(1, detailRows.length - 1);
  const columnWidths = columns.map((column) => Math.max(14, Math.min(30, column.label.length + 5)));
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
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="Report Data" sheetId="2" r:id="rId2"/><sheet name="Summary" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`),
    "xl/styles.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="4"><numFmt numFmtId="164" formatCode="&quot;₹&quot;#,##0.00"/><numFmt numFmtId="165" formatCode="dd-mmm-yyyy"/><numFmt numFmtId="166" formatCode="dd-mmm-yyyy hh:mm"/><numFmt numFmtId="167" formatCode="#,##0.0000"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="12"/><name val="Calibri"/></font><font><b/><color rgb="FF123B32"/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF123B32"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE0EFE6"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFD7E3DC"/></left><right style="thin"><color rgb="FFD7E3DC"/></right><top style="thin"><color rgb="FFD7E3DC"/></top><bottom style="thin"><color rgb="FFD7E3DC"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="10"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/><xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="3" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/><xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>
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
  return Number.isFinite(amount) ? `INR ${roundCurrency(amount).toLocaleString("en-IN")}` : "—";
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
    if (activeTab === "dealers") {
      navigate("/admin/dealers");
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
  const currencyMetrics = metrics.filter(([, , type]) => type === "currency");
  const countMetrics = metrics.filter(([, , type]) => type === "count");
  const financialChartData = useMemo(
    () => metricChartData(currencyMetrics, report?.summary, ["#123b32", "#2f855a", "#d69e2e", "#c05621"]),
    [currencyMetrics, report?.summary]
  );
  const countChartData = useMemo(
    () => metricChartData(countMetrics, report?.summary, ["#123b32", "#2f855a", "#d69e2e", "#c05621"]),
    [countMetrics, report?.summary]
  );
  const chartOptions = (currency) => ({
    indexAxis: "y",
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          label: (context) => currency
            ? formatCurrency(context.raw)
            : Number(context.raw || 0).toLocaleString("en-IN")
        }
      }
    },
    scales: {
      x: {
        beginAtZero: true,
        grid: { color: "#e2e8f0" },
        ticks: {
          color: "#64748b",
          font: { size: 12 },
          maxTicksLimit: 6,
          callback: (value) => currency
            ? formatCurrency(value)
            : Number(value).toLocaleString("en-IN")
        }
      },
      y: { grid: { display: false }, ticks: { color: "#475569", font: { size: 12 } } }
    }
  });

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-6 pb-8">
      <header className="relative isolate overflow-hidden rounded-3xl bg-gradient-to-br from-[#064A41] via-[#056458] to-[#087568] px-5 py-7 text-white shadow-lg shadow-emerald-950/10 sm:px-8 sm:py-8">
        <div className="pointer-events-none absolute -right-12 -top-24 -z-10 h-64 w-64 rounded-full border-[30px] border-white/5" />
        <div className="pointer-events-none absolute inset-y-0 right-0 -z-10 w-1/2 bg-gradient-to-l from-white/[0.06] to-transparent" />
        <div className="relative flex flex-col items-start justify-between gap-5 xl:flex-row xl:items-center">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-200">Business Overview</p>
            <h1 className="mt-1 text-2xl font-extrabold tracking-tight sm:text-3xl">Reports</h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-white/75">
              Review loan, billing and dealer activity, then export or share your reports.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => exportReport("xlsx")} disabled={!report || loading || exporting} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 text-sm font-bold text-white transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-50">
              {exporting ? <LoaderCircle className="animate-spin" size={16} /> : <FileSpreadsheet size={16} />} Excel
            </button>
            <button type="button" onClick={() => exportReport("pdf")} disabled={!report || loading || exporting} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 text-sm font-bold text-white transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-50">
              <FileText size={16} /> PDF
            </button>
            <button type="button" onClick={handleShare} disabled={!report || loading || sharing} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 text-sm font-bold text-white transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-50">
              {sharing ? <LoaderCircle className="animate-spin" size={16} /> : <Share2 size={16} />} Share
            </button>
          </div>
        </div>
      </header>

      <nav aria-label="Report tabs" role="tablist" className="flex gap-1.5 overflow-x-auto rounded-2xl border border-emerald-100 bg-white p-2 shadow-sm">
        {TABS.map((tab) => (
          <button key={tab.id} id={`report-tab-${tab.id}`} type="button" role="tab" aria-selected={activeTab === tab.id} aria-controls="report-panel" onClick={() => changeTab(tab.id)} className={`shrink-0 rounded-xl px-4 py-3 text-sm font-bold transition ${activeTab === tab.id ? "bg-[#123b32] text-white shadow-md shadow-emerald-950/15" : "text-slate-600 hover:bg-emerald-50 hover:text-emerald-900"}`}>
            {tab.label}
          </button>
        ))}
      </nav>

      <section aria-label="Report filters" className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm xl:flex-row xl:items-end">
        <div className="flex items-center gap-3 xl:w-44 xl:shrink-0 xl:pb-1">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-800"><FilterX size={18} /></span>
          <div>
            <h2 className="text-sm font-extrabold text-slate-800">Refine report</h2>
            <p className="mt-0.5 text-xs text-slate-500">Filter the results below</p>
          </div>
        </div>
        <label className="relative w-full xl:w-64 xl:shrink-0">
          <span className="sr-only">{activeTab === "dealers" ? "Search dealer name, contact, phone, or code" : "Search customer name, mobile, or loan ID"}</span>
          <Search aria-hidden="true" size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={filters.search} onChange={(event) => updateFilter("search", event.target.value)} placeholder={activeTab === "dealers" ? "Dealer, contact, phone or code" : "Customer, mobile, loan or bill ID"} className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm outline-none transition focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100" />
        </label>
        <div className="grid w-full gap-3 sm:grid-cols-2 xl:flex-1 xl:grid-cols-[repeat(4,minmax(130px,1fr))_auto]">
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
          {activeTab !== "billing" && activeTab !== "dealers" && (
            <label>
              <span className="sr-only">Loan status</span>
              <select value={filters.status} onChange={(event) => updateFilter("status", event.target.value)} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100">
                <option value="">All statuses</option>
                {LOAN_STATUS_OPTIONS.map((status) => <option key={status} value={status}>{status}</option>)}
              </select>
            </label>
          )}
          {activeTab === "dealers" && (
            <label>
              <span className="sr-only">Dealer status</span>
              <select value={filters.status} onChange={(event) => updateFilter("status", event.target.value)} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100">
                <option value="">All dealer statuses</option>
                {DEALER_STATUS_OPTIONS.map((status) => <option key={status} value={status}>{status}</option>)}
              </select>
            </label>
          )}
          {activeTab === "billing" && (
            <>
              <label>
                <span className="sr-only">Payment status</span>
                <select value={filters.status} onChange={(event) => updateFilter("status", event.target.value)} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100">
                  <option value="">All payment statuses</option>
                  {BILLING_STATUS_OPTIONS.map((status) => <option key={status} value={status}>{status}</option>)}
                </select>
              </label>
              <label>
                <span className="sr-only">Payment method</span>
                <select value={filters.paymentMethod} onChange={(event) => updateFilter("paymentMethod", event.target.value)} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100">
                  <option value="">All payment methods</option>
                  {PAYMENT_METHODS.map((method) => <option key={method} value={method}>{method}</option>)}
                </select>
              </label>
            </>
          )}
          {hasFilters && (
            <button type="button" onClick={clearFilters} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-bold text-slate-600 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700">
              <FilterX size={15} /> Clear Filters
            </button>
          )}
        </div>
      </section>

      <div id="report-panel" role="tabpanel" aria-labelledby={`report-tab-${activeTab}`} className="space-y-6">
        {error ? (
          <section role="alert" className="rounded-xl border border-rose-200 bg-white p-8 text-center shadow-sm">
            <p className="font-bold text-slate-800">This report could not be loaded.</p>
            <p className="mt-1 text-sm text-rose-700">{error}</p>
            <button type="button" onClick={() => setRetryKey((current) => current + 1)} className="mt-4 rounded-lg bg-emerald-800 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-900">Try again</button>
          </section>
        ) : loading && !report ? <ReportSkeleton /> : (
          <>
            <section aria-label={`${config.title} summary`} className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${metrics.length === 4 ? "xl:grid-cols-4" : "xl:grid-cols-2"}`}>
              {metrics.map(([key, label, type, iconName], index) => {
                const Icon = ICONS[iconName] || Wallet;
                const value = Number(report?.summary?.[key] || 0);
                const themes = [
                  { card: "border-emerald-200 bg-gradient-to-br from-white to-emerald-50", icon: "bg-emerald-100 text-emerald-800", accent: "bg-emerald-600", badge: "bg-emerald-100 text-emerald-800" },
                  { card: "border-amber-200 bg-gradient-to-br from-white to-amber-50", icon: "bg-amber-100 text-amber-800", accent: "bg-amber-500", badge: "bg-amber-100 text-amber-800" },
                  { card: "border-sky-200 bg-gradient-to-br from-white to-sky-50", icon: "bg-sky-100 text-sky-800", accent: "bg-sky-600", badge: "bg-sky-100 text-sky-800" },
                  { card: "border-rose-200 bg-gradient-to-br from-white to-rose-50", icon: "bg-rose-100 text-rose-800", accent: "bg-rose-500", badge: "bg-rose-100 text-rose-800" }
                ];
                const theme = themes[index % themes.length];
                return (
                  <article key={key} className={`group relative min-h-36 overflow-hidden rounded-2xl border p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg ${theme.card}`}>
                    <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1.5 ${theme.accent}`} />
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-500">{label}</p>
                        <p className="mt-2 break-words text-2xl font-black tracking-tight text-slate-900">{type === "currency" ? formatCurrency(value) : value.toLocaleString("en-IN")}</p>
                      </div>
                      <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${theme.icon}`}><Icon size={22} /></span>
                    </div>
                    <div className="mt-4 flex items-center justify-between gap-3">
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${theme.badge}`}>
                        <span className="h-1.5 w-1.5 rounded-full bg-current" />
                        {type === "currency" ? "Financial summary" : "Record count"}
                      </span>
                      <button type="button" onClick={() => document.getElementById("report-table")?.scrollIntoView({ behavior: "smooth", block: "start" })} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-slate-600 transition hover:bg-white/80 hover:text-emerald-900" aria-label={`View ${label} in table`}>
                        View data <ArrowRight size={14} />
                      </button>
                    </div>
                  </article>
                );
              })}
            </section>

            <section aria-label={`${config.title} charts`} className="grid gap-5 xl:grid-cols-2">
              <article className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:shadow-md">
                <header className="flex items-center gap-3 border-b border-slate-100 px-5 py-4">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-800"><CircleDollarSign size={19} /></span>
                  <div><h2 className="text-base font-extrabold text-slate-900">Financial Overview</h2><p className="mt-0.5 text-xs text-slate-500">Amounts across the selected report</p></div>
                </header>
                <div className="h-64 p-4">
                  <Bar data={financialChartData} options={chartOptions(true)} />
                </div>
              </article>
              <article className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:shadow-md">
                <header className="flex items-center gap-3 border-b border-slate-100 px-5 py-4">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-sky-800"><FileText size={19} /></span>
                  <div><h2 className="text-base font-extrabold text-slate-900">Record Counts</h2><p className="mt-0.5 text-xs text-slate-500">Records grouped by report metric</p></div>
                </header>
                <div className="h-64 p-4">
                  <Bar data={countChartData} options={chartOptions(false)} />
                </div>
              </article>
            </section>

            <section id="report-table" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-gradient-to-r from-white to-emerald-50/50 px-5 py-4">
                <div>
                  <h2 className="text-base font-extrabold text-slate-900">{config.title} report</h2>
                  <p className="mt-1 text-sm text-slate-500">{report?.pagination?.total || 0} matching records</p>
                </div>
                {loading && <span className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800"><LoaderCircle className="animate-spin" size={14} /> Updating results</span>}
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
                    <table className="w-full min-w-[1100px] whitespace-nowrap text-left text-sm">
                      <thead className="bg-[#f1f7f4] text-xs uppercase tracking-wide text-emerald-950">
                        <tr>{config.columns.map((column) => <th key={column.key} scope="col" className="whitespace-nowrap px-4 py-4 font-extrabold">{column.label}</th>)}<th scope="col" className="px-4 py-4 text-right font-extrabold">Actions</th></tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {rows.map((row) => (
                          <tr key={`${row.bill_id || row.id}-${row.transaction_id || row.payment_status || "loan"}`} onClick={() => openRow(row)} onKeyDown={(event) => { if (event.key === "Enter") openRow(row); }} tabIndex={0} className="cursor-pointer text-sm text-slate-700 transition even:bg-slate-50/40 hover:bg-emerald-50/70 focus:bg-emerald-50 focus:outline-none">
                            {config.columns.map((column) => {
                              let value = column.key === "final_status" ? row.final_status : row[column.key];
                              if (column.key === "shop") value = report?.companyName;
                              if (column.key === "loan") value = "—";
                              const statusCell = ["loan_status", "payment_status", "release_status", "final_status", "status"].includes(column.key);
                              if (statusCell) {
                                value = column.key === "final_status" ? row.final_status : value;
                                return <td key={column.key} className="px-4 py-4"><span className={`inline-flex rounded-full px-3 py-1.5 text-xs font-bold ${String(value).toLowerCase().includes("overdue") || value === "Refunded" ? "bg-rose-50 text-rose-700" : value === "Active" || value === "Completed" || value === "Released" || value === "Received" ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>{value || "—"}</span></td>;
                              }
                              return <td key={column.key} className={`px-4 py-4 ${column.type === "currency" ? "font-bold tabular-nums text-slate-900" : "font-medium text-slate-700"}`}>{displayValue(value, column.type)}</td>;
                            })}
                            <td className="px-4 py-4 text-right">
                              <button type="button" onClick={(event) => { event.stopPropagation(); openRow(row); }} className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs font-bold text-emerald-800 transition hover:border-emerald-300 hover:bg-emerald-50">
                                View details <ArrowRight size={14} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/60 px-5 py-4">
                    <p className="text-sm font-medium text-slate-500">Page {report.pagination.page} of {report.pagination.totalPages}</p>
                    <div className="flex items-center gap-2">
                      <button type="button" disabled={page <= 1 || loading} onClick={() => setPage((current) => Math.max(1, current - 1))} className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 text-sm font-bold text-slate-600 transition hover:border-emerald-200 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-40"><ArrowLeft size={15} /> Previous</button>
                      <button type="button" disabled={page >= report.pagination.totalPages || loading} onClick={() => setPage((current) => current + 1)} className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-emerald-800 bg-emerald-800 px-4 text-sm font-bold text-white transition hover:bg-emerald-900 disabled:cursor-not-allowed disabled:opacity-40">Next <ArrowRight size={15} /></button>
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
