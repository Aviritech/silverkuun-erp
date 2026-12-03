import type { Bar, MonthPoint } from "./compute";

/**
 * Two series colours from the validated reference palette (blue, orange): they pass the lightness, chroma and
 * colour-blind separation checks on white. Orange is under 3:1 against white, so every chart also shows its
 * figures as text or in a table. Text always stays in the text colours, never the series colour.
 */
export const SERIES = { first: "#257de0", second: "#f47230" } as const;

/**
 * A ranked horizontal bar per row with its figure written beside it: one series, so no legend; the card title
 * names what is measured. Hovering a bar shows the exact figure and the note.
 */
export function BarList({ bars, format = (n) => n.toLocaleString("en-NG"), max }: { bars: Bar[]; format?: (n: number) => string; max?: number }) {
  const top = max ?? Math.max(0, ...bars.map((b) => b.value));
  return (
    <ul className="space-y-2.5 text-sm">
      {bars.map((b) => {
        const pct = top > 0 ? Math.max(0, Math.min(100, (b.value / top) * 100)) : 0;
        const tip = `${b.label}: ${format(b.value)}${b.note ? ` (${b.note})` : ""}`;
        return (
          <li key={b.key} title={tip}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="truncate text-zinc-700">{b.label}</span>
              <span className="shrink-0 tabular-nums">
                <span className="font-medium text-ink">{format(b.value)}</span>
                {b.note && <span className="ml-1.5 text-xs text-zinc-500">{b.note}</span>}
              </span>
            </div>
            <div className="mt-1 h-2 rounded-full bg-zinc-100">
              {pct > 0 && <div className="h-2 rounded-full" style={{ width: `${Math.max(pct, 1.5)}%`, backgroundColor: SERIES.first }} />}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Joiners and leavers per month as paired columns on one scale, with a legend, a tooltip on each column, and the
 * same figures in a table underneath.
 */
export function JoinersLeaversChart({ points }: { points: MonthPoint[] }) {
  const W = 640;
  const H = 180;
  const pad = { top: 12, right: 8, bottom: 26, left: 28 };
  const max = Math.max(1, ...points.flatMap((p) => [p.joined, p.left]));
  const top = max <= 4 ? max : Math.ceil(max / 2) * 2;
  const plotH = H - pad.top - pad.bottom;
  const slot = (W - pad.left - pad.right) / points.length;
  const barW = Math.min(14, (slot - 8) / 2);
  const y = (v: number) => pad.top + plotH * (1 - v / top);
  const ticks = top <= 4 ? Array.from({ length: top + 1 }, (_, i) => i) : [0, top / 2, top];

  // A column with a 4px rounded top and a square foot on the baseline.
  const column = (x: number, v: number) => {
    if (v === 0) return "";
    const h = plotH * (v / top);
    const r = Math.min(4, h, barW / 2);
    const base = y(0);
    const t = base - h;
    return `M${x},${base} V${t + r} Q${x},${t} ${x + r},${t} H${x + barW - r} Q${x + barW},${t} ${x + barW},${t + r} V${base} Z`;
  };

  return (
    <div>
      <div className="mb-2 flex justify-end gap-4 text-xs text-zinc-600">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: SERIES.first }} /> Joined
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: SERIES.second }} /> Left
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Staff who joined and left in each of the last twelve months">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.left} x2={W - pad.right} y1={y(t)} y2={y(t)} stroke="currentColor" className="text-zinc-100" />
            <text x={pad.left - 6} y={y(t) + 3.5} textAnchor="end" className="fill-zinc-400 text-[10px]">
              {t}
            </text>
          </g>
        ))}
        {points.map((p, i) => {
          const left = pad.left + i * slot + (slot - (barW * 2 + 2)) / 2;
          const tip = `${p.label}: ${p.joined} joined, ${p.left} left`;
          return (
            <g key={p.month}>
              <title>{tip}</title>
              {/* A hit area the full height of the month, bigger than the columns. */}
              <rect x={pad.left + i * slot} y={pad.top} width={slot} height={plotH} fill="transparent" />
              <path d={column(left, p.joined)} fill={SERIES.first} />
              <path d={column(left + barW + 2, p.left)} fill={SERIES.second} />
              <text x={pad.left + i * slot + slot / 2} y={H - 8} textAnchor="middle" className="fill-zinc-500 text-[10px]">
                {p.label}
              </text>
            </g>
          );
        })}
      </svg>
      <details className="mt-2 text-xs text-zinc-600">
        <summary className="cursor-pointer select-none">Show as a table</summary>
        <table className="mt-2 w-full text-left tabular-nums">
          <thead className="text-zinc-500">
            <tr>
              <th className="py-1 pr-4 font-medium">Month</th>
              <th className="py-1 pr-4 font-medium">Joined</th>
              <th className="py-1 font-medium">Left</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.month} className="border-t border-zinc-100">
                <td className="py-1 pr-4">{p.month}</td>
                <td className="py-1 pr-4">{p.joined}</td>
                <td className="py-1">{p.left}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
