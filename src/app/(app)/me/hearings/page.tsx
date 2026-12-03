import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { formatDate, formatDateTime } from "@/lib/format";
import { addRecommendation, answerHearing } from "@/modules/hr/disciplinary/actions";
import { AnswerForm, RecommendationForm } from "@/modules/hr/disciplinary/components";
import { CASE_STATUSES, PARTICIPANT_ROLES, RESPONSES, formatHearing } from "@/modules/hr/disciplinary/constants";
import { getCaseBundle, listMyHearings, type CaseBundle, type MyHearing } from "@/modules/hr/disciplinary/queries";
import { requireMyEmployee } from "@/modules/me/queries";

function Hearing({ h, bundle }: { h: MyHearing; bundle: CaseBundle }) {
  const s = CASE_STATUSES[h.status];
  const r = RESPONSES[h.my_response];
  const open = h.status !== "concluded";
  const byEmployee = new Map(bundle.people.filter((p) => p.employee_id).map((p) => [p.employee_id!, p.full_name]));
  const byStaff = new Map(bundle.people.filter((p) => p.staff_id).map((p) => [p.staff_id!, p.full_name]));
  const committee = bundle.participants.filter((p) => p.role === "member").map((p) => byEmployee.get(p.employee_id) ?? "Employee");
  const witnesses = bundle.participants.filter((p) => p.role === "witness").map((p) => byEmployee.get(p.employee_id) ?? "Employee");

  return (
    <li className="space-y-3 py-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{h.title}</span>
        <Badge tone={s.tone}>{s.label}</Badge>
        <span className="text-xs text-zinc-500">You are invited as: {PARTICIPANT_ROLES[h.my_role].toLowerCase()}</span>
      </div>
      <p className="text-zinc-700">
        {h.my_role === "staff" ? "A disciplinary hearing about you." : `A disciplinary hearing about ${h.employee_name}.`}
        {" "}
        {formatHearing(h.hearing_at)}
        {h.venue && `, ${h.venue}`}.
      </p>
      {h.description && <p className="whitespace-pre-line text-zinc-600">{h.description}</p>}
      <p className="text-xs text-zinc-500">
        Committee: {committee.join(", ") || "—"}
        {witnesses.length > 0 && ` · Witnesses: ${witnesses.join(", ")}`}
      </p>

      <div className="flex flex-wrap items-start gap-2">
        <span className="pt-2">
          Your answer: <Badge tone={r.tone}>{r.label}</Badge>
          {h.my_response_note && <span className="ml-2 text-xs text-zinc-500">{h.my_response_note}</span>}
        </span>
        {open && h.my_response !== "accepted" && <AnswerForm action={answerHearing.bind(null, h.id, true)} accept />}
        {open && h.my_response !== "declined" && <AnswerForm action={answerHearing.bind(null, h.id, false)} accept={false} />}
      </div>

      {h.my_role === "member" && (
        <div className="rounded-lg bg-zinc-50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium">Recommendations</p>
            {open && <RecommendationForm action={addRecommendation.bind(null, h.id)} />}
          </div>
          {bundle.recommendations.length === 0 ? (
            <p className="mt-2 text-zinc-500">None yet. Only HR and the committee see these.</p>
          ) : (
            <ul className="mt-2 divide-y divide-zinc-200">
              {bundle.recommendations.map((rec) => (
                <li key={rec.id} className="py-2">
                  <p className="text-xs text-zinc-500">
                    {byStaff.get(rec.author_id) ?? "Committee member"}, {formatDateTime(rec.created_at)}
                  </p>
                  <p className="whitespace-pre-line">{rec.recommendation}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {h.status === "concluded" && (
        <div className="rounded-lg bg-emerald-50 p-3">
          <p className="text-xs text-emerald-800">Concluded {formatDate(h.concluded_at)}</p>
          {h.outcome && <p className="mt-1 font-medium">{h.outcome}</p>}
          <p className="mt-1 whitespace-pre-line">{h.conclusion}</p>
        </div>
      )}
    </li>
  );
}

export default async function MyHearingsPage() {
  await requireMyEmployee();
  const hearings = await listMyHearings();
  const bundles = await Promise.all(hearings.map((h) => getCaseBundle(h.id)));
  const open = hearings.map((h, i) => ({ h, b: bundles[i] })).filter(({ h }) => h.status !== "concluded");
  const past = hearings.map((h, i) => ({ h, b: bundles[i] })).filter(({ h }) => h.status === "concluded");

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader title="My hearings" description="Disciplinary hearings you are invited to. Accept or decline each invitation." />
      <Card title="Coming up">
        {open.length === 0 ? (
          <EmptyState>You have no hearings to attend.</EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {open.map(({ h, b }) => (
              <Hearing key={h.id} h={h} bundle={b} />
            ))}
          </ul>
        )}
      </Card>
      {past.length > 0 && (
        <Card title="Concluded">
          <ul className="divide-y divide-zinc-100">
            {past.map(({ h, b }) => (
              <Hearing key={h.id} h={h} bundle={b} />
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
