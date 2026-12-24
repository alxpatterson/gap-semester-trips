"use client";

import { budgetSummary, CATEGORIES, money } from "@/lib/logic";
import type { Booking, Category, Plan } from "@/lib/types";

export const CATEGORY_COLOR: Record<Category, string> = {
  stays: "var(--k-base)",
  transport: "var(--k-travel)",
  food: "var(--k-weekend)",
  bars: "var(--k-bar)",
  events: "var(--k-event)",
  other: "var(--k-other)",
};

/** The budget as a single header chip, so the calendar gets the whole screen. */
export function BudgetChip({ plan, bookings, loaded, onOpen }: { plan: Plan; bookings: Booking[]; loaded: boolean; onOpen: () => void }) {
  const budget = Number(plan.budget_usd) || 0;
  const cur = plan.currency || "USD";
  const { spent, planned, left } = budgetSummary(bookings, budget);
  return (
    <button
      className={`chip b-chip ${left < 0 ? "bad" : ""}`}
      onClick={onOpen}
      title={`${money(spent, cur)} booked of ${money(budget, cur)}${planned > 0 ? ` · ${money(planned, cur)} more planned` : ""}. Tap for the breakdown.`}
    >
      <span className="dot" />
      <b>{loaded ? (left < 0 ? "−" : "") + money(Math.abs(left), cur) : "—"}</b> left
    </button>
  );
}

export default function BudgetPanel({
  plan,
  bookings,
  loaded,
  onPickCategory,
}: {
  plan: Plan;
  bookings: Booking[];
  loaded: boolean;
  onPickCategory: (c: Category) => void;
}) {
  const budget = Number(plan.budget_usd) || 0;
  const cur = plan.currency || "USD";
  const { byCategory, spent, planned, left } = budgetSummary(bookings, budget);
  return (
    <section className="budget" aria-label="Budget">
      <div className="b-head">
        <span className="b-label">Budget left</span>
        <span className={`b-left ${left < 0 ? "neg" : ""}`}>{loaded ? (left < 0 ? "−" : "") + money(Math.abs(left), cur) : "—"}</span>
        <span className="b-of" title={`${money(spent, cur)} booked of ${money(budget, cur)}`}>
          of {money(budget, cur)}
          {planned > 0 && ` · ${money(planned, cur)} planned`}
          {plan.budget_note && ` · ${plan.budget_note}`}
        </span>
      </div>
      <div className="b-bar">
        {(Object.entries(byCategory) as [Category, number][])
          .filter(([, v]) => v > 0)
          .map(([k, v]) => (
            <span key={k} style={{ width: `${Math.min(100, (v / Math.max(budget, 1)) * 100)}%`, background: CATEGORY_COLOR[k] }} title={`${k}: ${money(v, cur)}`} />
          ))}
      </div>
      <div className="b-cats">
        {/* Bars only once there's something to show, so the row stays on one line on a phone. */}
        {CATEGORIES.filter(([k]) => k !== "bars" || byCategory.bars > 0).map(([k, label]) => (
          <button key={k} className="b-cat" onClick={() => onPickCategory(k)} title={`Show ${label.toLowerCase()} bookings`}>
            <i style={{ background: CATEGORY_COLOR[k] }} />
            {label} <b>{money(byCategory[k], cur)}</b>
          </button>
        ))}
        {byCategory.other > 0 && (
          <span className="b-cat">
            <i style={{ background: CATEGORY_COLOR.other }} />
            Other <b>{money(byCategory.other, cur)}</b>
          </span>
        )}
      </div>
    </section>
  );
}
