import { useState } from "react";
import { CalendarDays } from "lucide-react";
import { DATE_RANGE_OPTIONS, resolveDatePreset } from "./dateRange";

export default function DateRangeFilter({
  onApply,
  initialValue,
  className = "",
  compact = false,
  initialPreset = "all",
  controlClassName = ""
}) {
  const startingPreset = initialValue?.preset || initialValue?.datePreset || (initialValue?.startDate ? "custom" : initialPreset);
  const [preset, setPreset] = useState(startingPreset);
  const [customRange, setCustomRange] = useState({
    startDate: initialValue?.startDate || "",
    endDate: initialValue?.endDate || ""
  });

  const changePreset = (nextPreset) => {
    setPreset(nextPreset);
    if (nextPreset === "custom") {
      onApply(customRange.startDate && customRange.endDate
        ? { preset: "custom", ...customRange }
        : resolveDatePreset("all"));
      return;
    }
    onApply(resolveDatePreset(nextPreset));
  };

  return (
    <div className={`min-w-0 ${className}`}>
      <div className="flex flex-wrap items-center gap-2">
        <label className={`flex min-h-11 min-w-0 items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 text-sm font-semibold text-slate-700 focus-within:border-[#008577] focus-within:ring-2 focus-within:ring-emerald-800/10 ${compact && preset !== "custom" ? "w-40 shrink-0" : "flex-1"} ${controlClassName}`}>
          <CalendarDays size={16} className="shrink-0 text-[#008577]" aria-hidden="true" />
          <span className="sr-only">Filter records by date</span>
          <select
            value={preset}
            onChange={(event) => changePreset(event.target.value)}
            aria-label="Date range preset"
            className="w-full bg-transparent py-2 text-slate-700 outline-none [&_option]:text-slate-900"
          >
            {DATE_RANGE_OPTIONS.map(([option, label]) => <option key={option} value={option}>{label}</option>)}
          </select>
        </label>
      </div>
      {preset === "custom" && (
        <div className="mt-3 grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="min-w-0 text-xs font-semibold text-slate-600">
            Start Date
            <input
              type="date"
              value={customRange.startDate}
              max={customRange.endDate || undefined}
              onChange={(event) => {
                const nextRange = { ...customRange, startDate: event.target.value };
                setCustomRange(nextRange);
                onApply(nextRange.startDate && nextRange.endDate && nextRange.startDate <= nextRange.endDate
                  ? { preset: "custom", ...nextRange }
                  : resolveDatePreset("all"));
              }}
              className="mt-1 min-h-11 w-full min-w-0 rounded-lg border border-gray-200 bg-white px-3 text-sm font-normal text-slate-700 focus:border-[#008577] focus:outline-none"
            />
          </label>
          <label className="min-w-0 text-xs font-semibold text-slate-600">
            End Date
            <input
              type="date"
              value={customRange.endDate}
              min={customRange.startDate || undefined}
              onChange={(event) => {
                const nextRange = { ...customRange, endDate: event.target.value };
                setCustomRange(nextRange);
                onApply(nextRange.startDate && nextRange.endDate && nextRange.startDate <= nextRange.endDate
                  ? { preset: "custom", ...nextRange }
                  : resolveDatePreset("all"));
              }}
              className="mt-1 min-h-11 w-full min-w-0 rounded-lg border border-gray-200 bg-white px-3 text-sm font-normal text-slate-700 focus:border-[#008577] focus:outline-none"
            />
          </label>
        </div>
      )}
    </div>
  );
}
