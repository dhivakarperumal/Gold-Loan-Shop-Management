import React from "react";
import { FiChevronRight } from "react-icons/fi";

/**
 * Renders the admin dark-themed KPI summary cards with icon badge, trend indicator,
 * action chevron button, and mini bar chart accent.
 */
const StatCardGrid = ({
    cards,
    gridClassName = "grid grid-cols-1 gap-x-2 gap-y-[20px] sm:grid-cols-2 xl:grid-cols-4",
}) => (
    <div className={gridClassName}>
        {cards.map((card) => (
            <article
                key={card.id || card.label}
                style={card.cardStyle}
                className="relative flex h-[160px] min-w-0 items-center gap-3 overflow-hidden rounded-xl border-l-4 border-y border-r p-3 shadow-[0_3px_12px_rgba(30,41,59,0.1)] transition-all hover:-translate-y-0.5 hover:shadow-md"
            >
                <div style={card.iconStyle} className="z-10 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-xl shadow-md">
                    {card.icon}
                </div>
                <div className="relative z-10 min-w-0 self-center">
                    <p style={{ color: "#E2E8F0" }} className="truncate text-[11px] font-semibold">{card.label}</p>
                    <p style={{ color: "#FFFFFF" }} className="mt-1 truncate text-[19px] font-black leading-none tracking-tight">{card.value}</p>
                    <div style={{ color: card.trendColor }} className="mt-2 flex items-center gap-1 text-[11px] font-extrabold">
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${card.pulse ? "animate-pulse bg-current" : "bg-current"}`} />
                        <span>{card.trend}</span>
                    </div>
                    <p style={{ color: "#CBD5E1" }} className="mt-0.5 text-[9px] font-medium">
                        {card.sub}
                    </p>
                </div>
                {card.onAction && (
                    <button
                        type="button"
                        aria-label={card.actionLabel || `Filter ${card.label}`}
                        title={card.actionLabel || `Filter ${card.label}`}
                        onClick={card.onAction}
                        className="absolute right-2 top-2 z-10 flex h-5 w-5 items-center justify-center rounded-full border border-black/5 bg-white/65 text-[10px] text-slate-700 transition hover:bg-white"
                    >
                        <FiChevronRight />
                    </button>
                )}
                <div style={{ color: card.chartColor }} className="absolute bottom-3 right-3 flex h-7 items-end gap-[3px]">
                    {[11, 17, 13, 23].map((height, index) => (
                        <span key={index} className="w-[4px] rounded-t-sm bg-current" style={{ height: `${height}px` }} />
                    ))}
                </div>
            </article>
        ))}
    </div>
);

export default StatCardGrid;
