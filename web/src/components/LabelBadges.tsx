import React from "react";
import { LABEL_FIELDS, PlayerLabels } from "../types/telemetry";

function badgeTone(key: keyof PlayerLabels | string, value: string): string {
  const v = (value || "").toLowerCase();
  if (key === "churn_risk" || key === "frustration") {
    if (v === "high") return "border-rose-500/40 bg-rose-500/15 text-rose-300";
    if (v === "medium" || v === "low") {
      if (key === "frustration" && v === "low") return "border-amber-500/40 bg-amber-500/15 text-amber-300";
      if (v === "medium") return "border-amber-500/40 bg-amber-500/15 text-amber-300";
    }
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-300";
  }
  if (key === "ltv_bucket") {
    if (v === "b3" || v === "b4") return "border-emerald-500/40 bg-emerald-500/15 text-emerald-300";
    if (v === "b1" || v === "b2") return "border-sky-500/40 bg-sky-500/15 text-sky-300";
    return "border-slate-700 bg-slate-800/80 text-slate-300";
  }
  if (key === "ad_tier") {
    if (v === "high" || v === "whale") return "border-violet-500/40 bg-violet-500/15 text-violet-300";
    if (v === "mid") return "border-indigo-500/40 bg-indigo-500/15 text-indigo-300";
    if (v === "low") return "border-sky-500/40 bg-sky-500/15 text-sky-300";
    return "border-slate-700 bg-slate-800/80 text-slate-400";
  }
  if (key === "skill_tier") {
    if (v === "expert" || v === "skilled") return "border-cyan-500/40 bg-cyan-500/15 text-cyan-300";
    if (v === "casual") return "border-blue-500/40 bg-blue-500/15 text-blue-300";
    return "border-slate-700 bg-slate-800/80 text-slate-300";
  }
  return "border-slate-700 bg-slate-800/80 text-slate-300";
}

export const LabelBadge: React.FC<{ field: keyof PlayerLabels; labelTitle?: string; value: string }> = ({
  field,
  labelTitle,
  value,
}) => (
  <span
    className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${badgeTone(
      field,
      value
    )}`}
    title={labelTitle ? `${labelTitle}: ${value}` : `${field}: ${value}`}
  >
    {labelTitle && <span className="opacity-65">{labelTitle}:</span>}
    <span>{value || "—"}</span>
  </span>
);

export const LabelBadgeGrid: React.FC<{ labels: PlayerLabels }> = ({ labels }) => (
  <div className="flex flex-wrap gap-1.5">
    {LABEL_FIELDS.map(({ key, label }) => (
      <LabelBadge key={key} field={key} labelTitle={label} value={labels[key]} />
    ))}
  </div>
);

export const DeviceTierBadge: React.FC<{ tier: string }> = ({ tier }) => {
  const t = (tier || "mid").toLowerCase();
  const cls =
    t === "high"
      ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
      : t === "low"
        ? "border-amber-500/35 bg-amber-500/15 text-amber-300"
        : "border-sky-500/35 bg-sky-500/15 text-sky-300";

  return (
    <span className={`inline-block rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase ${cls}`}>
      {t}
    </span>
  );
};
