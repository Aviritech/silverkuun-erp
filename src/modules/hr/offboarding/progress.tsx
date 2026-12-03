import { RESIGNATION_STEPS, stepIndex, type ResignationStatus } from "./constants";

/** The resignation's steps, with the ones done ticked and the current one highlighted. */
export function ResignationProgress({ status }: { status: ResignationStatus }) {
  if (status === "withdrawn") return null;
  const at = stepIndex(status);
  return (
    <ol className="flex flex-wrap gap-x-1 gap-y-2 text-xs">
      {RESIGNATION_STEPS.map((s, i) => {
        const done = i < at || status === "completed";
        const current = i === at && status !== "completed";
        return (
          <li key={s.status} className="flex items-center gap-1">
            <span
              className={
                done
                  ? "rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-800 ring-1 ring-inset ring-emerald-200"
                  : current
                    ? "rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-900 ring-1 ring-inset ring-amber-300"
                    : "rounded-full bg-zinc-50 px-2 py-0.5 text-zinc-500 ring-1 ring-inset ring-zinc-200"
              }
            >
              {done ? "✓ " : ""}
              {s.label}
              {current && status === "closing_scheduled" ? " (closing on the last working day)" : ""}
            </span>
            {i < RESIGNATION_STEPS.length - 1 && <span className="text-zinc-300">›</span>}
          </li>
        );
      })}
    </ol>
  );
}
