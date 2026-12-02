import { strToU8, unzipSync, zipSync } from "fflate";

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&apos;");
}

function columnName(index) {
  let number = index + 1;
  let name = "";
  while (number > 0) {
    const remainder = (number - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    number = Math.floor((number - 1) / 26);
  }
  return name;
}

function worksheetXml(rows) {
  const rowXml = rows.map((row, rowIndex) => {
    const cells = row.map((value, columnIndex) => {
      if (value == null || value === "") return "";
      const reference = `${columnName(columnIndex)}${rowIndex + 1}`;
      if (typeof value === "number" && Number.isFinite(value)) {
        return `<c r="${reference}"><v>${value}</v></c>`;
      }
      return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
    }).join("");
    return `<row r="${rowIndex + 1}">${cells}</row>`;
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml}</sheetData></worksheet>`;
}

export function downloadXlsx(sheets, filename) {
  const sheetDefinitions = sheets.map((sheet, index) => (
    `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`
  )).join("");
  const relationships = sheets.map((_, index) => (
    `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`
  )).join("");
  const overrides = sheets.map((_, index) => (
    `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
  )).join("");
  const files = {
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${overrides}</Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetDefinitions}</sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relationships}</Relationships>`)
  };
  sheets.forEach((sheet, index) => {
    files[`xl/worksheets/sheet${index + 1}.xml`] = strToU8(worksheetXml(sheet.rows));
  });
  const bytes = zipSync(files, { level: 6 });
  const url = URL.createObjectURL(new Blob([bytes], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function parseXml(xml, label) {
  const parsed = new DOMParser().parseFromString(xml, "application/xml");
  if (parsed.getElementsByTagName("parsererror").length) {
    throw new Error(`The Excel file has invalid ${label} data.`);
  }
  return parsed;
}

function normalizeZipPath(path) {
  const segments = [];
  for (const segment of path.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") segments.pop();
    else segments.push(segment);
  }
  return segments.join("/");
}

function columnIndex(reference) {
  const letters = reference.match(/^[A-Z]+/i)?.[0]?.toUpperCase();
  if (!letters) return -1;
  return [...letters].reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

export function readXlsxRows(bytes, sheetName) {
  const files = unzipSync(bytes);
  const decoder = new TextDecoder();
  const readFile = (path) => {
    const file = files[path];
    if (!file) throw new Error("The Excel workbook is missing required worksheet data.");
    return decoder.decode(file);
  };
  const workbook = parseXml(readFile("xl/workbook.xml"), "workbook");
  const relationships = parseXml(readFile("xl/_rels/workbook.xml.rels"), "workbook relationship");
  const sheets = [...workbook.getElementsByTagNameNS("*", "sheet")];
  const selectedSheet = (sheetName
    ? sheets.find((sheet) => sheet.getAttribute("name") === sheetName)
    : null) || sheets[0];
  if (!selectedSheet) throw new Error("The workbook does not contain any worksheets.");

  const relationshipId = selectedSheet.getAttributeNS(
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "id"
  ) || selectedSheet.getAttribute("r:id");
  const relation = [...relationships.getElementsByTagNameNS("*", "Relationship")]
    .find((item) => item.getAttribute("Id") === relationshipId);
  if (!relation) throw new Error("The Excel worksheet reference is invalid.");

  const target = relation.getAttribute("Target");
  const worksheetPath = normalizeZipPath(target.startsWith("/")
    ? target.slice(1)
    : target.startsWith("xl/") ? target : `xl/${target}`);
  const worksheet = parseXml(readFile(worksheetPath), "worksheet");
  const sharedStrings = files["xl/sharedStrings.xml"]
    ? [...parseXml(readFile("xl/sharedStrings.xml"), "shared strings")
      .getElementsByTagNameNS("*", "si")]
      .map((item) => item.textContent || "")
    : [];

  return [...worksheet.getElementsByTagNameNS("*", "row")].map((row) => {
    const values = [];
    for (const cell of row.getElementsByTagNameNS("*", "c")) {
      const index = columnIndex(cell.getAttribute("r"));
      if (index < 0) continue;
      const type = cell.getAttribute("t");
      const value = type === "inlineStr"
        ? cell.getElementsByTagNameNS("*", "is")[0]?.textContent || ""
        : cell.getElementsByTagNameNS("*", "v")[0]?.textContent || "";
      values[index] = type === "s" ? sharedStrings[Number(value)] || "" : value;
    }
    return values;
  });
}
