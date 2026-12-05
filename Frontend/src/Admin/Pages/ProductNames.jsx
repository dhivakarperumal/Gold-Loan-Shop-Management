import { useEffect, useRef, useState } from "react";
import { FiCheck, FiDownload, FiEdit2, FiFileText, FiPlus, FiUpload, FiX } from "react-icons/fi";
import { toast } from "react-hot-toast";
import api from "../../api";
import { downloadXlsx, readXlsxRows } from "../../utils/xlsxWorkbook";

const EMPTY_FORM = { name_en: "", name_ta: "" };
const PRODUCT_NAME_HEADERS = ["Product Name (English)", "Product Name (Tamil)", "Status"];
const MAX_IMPORT_SIZE = 10 * 1024 * 1024;

export default function ProductNames() {
  const [productNames, setProductNames] = useState([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [editingId, setEditingId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const importFileRef = useRef(null);

  useEffect(() => {
    let active = true;
    api.get("/product-names")
      .then(({ data }) => {
        if (!Array.isArray(data)) throw new Error("The server returned an invalid product name list.");
        if (active) setProductNames(data);
      })
      .catch((error) => {
        if (!active) return;
        console.error("Failed to load bilingual product names:", error);
        toast.error(error.response?.data?.message || error.message || "Could not load product names.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const resetForm = () => {
    setForm(EMPTY_FORM);
    setEditingId(null);
  };

  const saveProductName = async (event) => {
    event.preventDefault();
    const payload = {
      name_en: form.name_en.trim(),
      name_ta: form.name_ta.trim(),
      status: editingId
        ? productNames.find((item) => item.id === editingId)?.status || "Active"
        : "Active"
    };
    if (!payload.name_en || !payload.name_ta) {
      toast.error("Enter the product name in both English and Tamil.");
      return;
    }

    try {
      setSaving(true);
      if (editingId) {
        const { data } = await api.put(`/product-names/${editingId}`, payload);
        setProductNames((current) => current.map((item) => item.id === editingId ? data : item));
        toast.success("Product name updated.");
      } else {
        const { data } = await api.post("/product-names", payload);
        setProductNames((current) => [...current, data].sort((a, b) => a.name_en.localeCompare(b.name_en)));
        toast.success("Bilingual product name added.");
      }
      resetForm();
    } catch (error) {
      console.error("Failed to save bilingual product name:", error);
      toast.error(error.response?.data?.message || "Could not save product name.");
    } finally {
      setSaving(false);
    }
  };

  const editProductName = (item) => {
    setEditingId(item.id);
    setForm({ name_en: item.name_en, name_ta: item.name_ta });
  };

  const toggleProductNameStatus = async (item) => {
    const payload = {
      name_en: item.name_en,
      name_ta: item.name_ta,
      status: item.status === "Active" ? "Inactive" : "Active"
    };
    try {
      const { data } = await api.put(`/product-names/${item.id}`, payload);
      setProductNames((current) => current.map((row) => row.id === item.id ? data : row));
      toast.success(data.status === "Active" ? "Product name activated." : "Product name deactivated.");
    } catch (error) {
      console.error("Failed to change product name status:", error);
      toast.error(error.response?.data?.message || "Could not update product name status.");
    }
  };

  const exportProductNames = () => {
    downloadXlsx([{
      name: "Product Names",
      rows: [
        ["ID", ...PRODUCT_NAME_HEADERS],
        ...productNames.map((item) => [item.id, item.name_en, item.name_ta, item.status])
      ]
    }], "bilingual-product-names.xlsx");
  };

  const downloadImportTemplate = () => {
    downloadXlsx([{
      name: "Product Names",
      rows: [
        PRODUCT_NAME_HEADERS,
        ["Gold Necklace", "தங்க நெக்லஸ்", "Active"]
      ]
    }], "bilingual-product-names-template.xlsx");
  };

  const importProductNames = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_IMPORT_SIZE) {
      toast.error("The Excel file must be smaller than 10 MB.");
      return;
    }

    setImporting(true);
    try {
      const rows = readXlsxRows(new Uint8Array(await file.arrayBuffer()), "Product Names");
      const headers = rows[0]?.map((value) => String(value ?? "").trim().toLowerCase()) || [];
      const englishIndex = headers.findIndex((value) => (
        ["product name (english)", "english name", "name_en"].includes(value)
      ));
      const tamilIndex = headers.findIndex((value) => (
        ["product name (tamil)", "tamil name", "name_ta"].includes(value)
      ));
      const statusIndex = headers.findIndex((value) => value === "status");
      if (englishIndex < 0 || tamilIndex < 0) {
        throw new Error("The worksheet must include English and Tamil product-name columns. Download the template for the required format.");
      }

      const knownNames = new Set(productNames.map((item) => (
        `${item.name_en.trim().toLocaleLowerCase()}|${item.name_ta.trim().toLocaleLowerCase()}`
      )));
      const seenNames = new Set();
      const entries = [];
      const validationErrors = [];
      rows.slice(1).forEach((row, index) => {
        const rowNumber = index + 2;
        const nameEn = String(row[englishIndex] ?? "").trim();
        const nameTa = String(row[tamilIndex] ?? "").trim();
        const rawStatus = statusIndex < 0 ? "" : String(row[statusIndex] ?? "").trim();
        if (!nameEn && !nameTa && !rawStatus) return;
        if (!nameEn || !nameTa) {
          validationErrors.push(`Row ${rowNumber}: English and Tamil names are both required.`);
          return;
        }
        if (nameEn.length > 150 || nameTa.length > 150) {
          validationErrors.push(`Row ${rowNumber}: Names must be 150 characters or fewer.`);
          return;
        }
        const status = rawStatus ? rawStatus[0].toUpperCase() + rawStatus.slice(1).toLowerCase() : "Active";
        if (!["Active", "Inactive"].includes(status)) {
          validationErrors.push(`Row ${rowNumber}: Status must be Active or Inactive.`);
          return;
        }
        const key = `${nameEn.toLocaleLowerCase()}|${nameTa.toLocaleLowerCase()}`;
        if (knownNames.has(key) || seenNames.has(key)) {
          validationErrors.push(`Row ${rowNumber}: This English and Tamil name already exists.`);
          return;
        }
        seenNames.add(key);
        entries.push({ rowNumber, name_en: nameEn, name_ta: nameTa, status });
      });

      if (validationErrors.length) {
        toast.error(
          `${validationErrors.length} row(s) need attention. ${validationErrors.slice(0, 3).join(" ")}${validationErrors.length > 3 ? ` ${validationErrors.length - 3} more issue(s).` : ""}`,
          { duration: 8000 }
        );
        return;
      }
      if (entries.length === 0) {
        toast.error("The worksheet does not contain any product names to import.");
        return;
      }
      if (!window.confirm(`Import ${entries.length} product name${entries.length === 1 ? "" : "s"}? Existing names will not be changed.`)) {
        return;
      }

      const failures = [];
      const imported = [];
      for (const entry of entries) {
        try {
          const { data } = await api.post("/product-names", {
            name_en: entry.name_en,
            name_ta: entry.name_ta,
            status: entry.status
          });
          imported.push(data);
        } catch (error) {
          console.error(`Failed to import product name on row ${entry.rowNumber}:`, error);
          failures.push(`Row ${entry.rowNumber}: ${error.response?.data?.message || error.message || "Import failed."}`);
        }
      }
      if (imported.length) {
        setProductNames((current) => [...current, ...imported].sort((a, b) => a.name_en.localeCompare(b.name_en)));
      }
      if (failures.length) {
        toast.error(
          `Imported ${imported.length} of ${entries.length} names. ${failures.slice(0, 3).join(" ")}${failures.length > 3 ? ` ${failures.length - 3} more row(s) failed.` : ""}`,
          { duration: 8000 }
        );
      } else {
        toast.success(`Imported ${imported.length} product name${imported.length === 1 ? "" : "s"}.`);
      }
    } catch (error) {
      console.error("Failed to import product names from Excel:", error);
      toast.error(error.response?.data?.message || error.message || "Could not import the Excel file.");
    } finally {
      setImporting(false);
    }
  };

  return (
    <main className="space-y-5 p-4 sm:p-6">
      <header className="rounded-2xl bg-gradient-to-r from-[#064A41] to-[#087568] p-6 text-white shadow-sm">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-100">Product setup</p>
        <h1 className="mt-1 text-2xl font-extrabold">Bilingual Product Names</h1>
        <p className="mt-2 text-sm text-white/80">Create English and Tamil names for the manual billing product dropdown.</p>
      </header>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="font-bold text-slate-900">{editingId ? "Edit Product Name" : "Add Product Name"}</h2>
        <form onSubmit={saveProductName} className="mt-4 grid gap-4 md:grid-cols-2">
          <label className="block text-sm font-semibold text-slate-700">
            Product Name (English) *
            <input
              className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-[#008577] focus:ring-2 focus:ring-emerald-100"
              value={form.name_en}
              onChange={(event) => setForm((current) => ({ ...current, name_en: event.target.value }))}
              maxLength={150}
              required
              autoComplete="off"
              placeholder="Example: Gold Necklace"
            />
          </label>
          <label className="block text-sm font-semibold text-slate-700">
            Product Name (Tamil) *
            <input
              lang="ta"
              className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-[#008577] focus:ring-2 focus:ring-emerald-100"
              value={form.name_ta}
              onChange={(event) => setForm((current) => ({ ...current, name_ta: event.target.value }))}
              maxLength={150}
              required
              autoComplete="off"
              placeholder="உதாரணம்: தங்க நெக்லஸ்"
            />
          </label>
          <div className="flex flex-wrap gap-2 md:col-span-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-[#00695C] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#008577] disabled:opacity-60"
            >
              {editingId ? <FiCheck /> : <FiPlus />}
              {saving ? "Saving..." : editingId ? "Update Name" : "Add Name"}
            </button>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50"
              >
                <FiX /> Cancel
              </button>
            )}
          </div>
        </form>
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 p-5">
          <div>
            <h2 className="font-bold text-slate-900">Saved Product Names</h2>
            <p className="mt-1 text-xs text-slate-500">Inactive names stay on existing bills but are hidden from new billing selections. Excel imports add new names; duplicates are not overwritten.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">{productNames.length} total</span>
            <input
              ref={importFileRef}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="hidden"
              onChange={importProductNames}
            />
            <button
              type="button"
              onClick={() => importFileRef.current?.click()}
              disabled={importing || loading}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <FiUpload /> {importing ? "Importing..." : "Import Excel"}
            </button>
            <button
              type="button"
              onClick={exportProductNames}
              disabled={loading || productNames.length === 0}
              className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
            >
              <FiDownload /> Export Excel
            </button>
            <button
              type="button"
              onClick={downloadImportTemplate}
              disabled={importing}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <FiFileText /> Template
            </button>
          </div>
        </div>
        {loading ? (
          <p className="p-8 text-center text-sm text-slate-500">Loading product names...</p>
        ) : productNames.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">No bilingual product names yet. Add one above.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-5 py-3">English Name</th>
                  <th className="px-5 py-3">Tamil Name</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {productNames.map((item) => (
                  <tr key={item.id}>
                    <td className="px-5 py-3 font-semibold text-slate-800">{item.name_en}</td>
                    <td lang="ta" className="px-5 py-3 text-slate-700">{item.name_ta}</td>
                    <td className="px-5 py-3">
                      <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${item.status === "Active" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>
                        {item.status}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => editProductName(item)}
                          className="rounded-lg p-2 text-sky-700 hover:bg-sky-50"
                          aria-label={`Edit ${item.name_en}`}
                          title="Edit"
                        >
                          <FiEdit2 />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleProductNameStatus(item)}
                          className={`rounded-lg px-3 py-1.5 text-xs font-bold ${item.status === "Active" ? "text-rose-700 hover:bg-rose-50" : "text-emerald-700 hover:bg-emerald-50"}`}
                        >
                          {item.status === "Active" ? "Deactivate" : "Activate"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
