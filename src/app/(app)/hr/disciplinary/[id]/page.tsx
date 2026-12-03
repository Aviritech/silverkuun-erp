import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { ActionButton } from "@/components/action-button";
import { Badge, ButtonLink, Card, EmptyState, PageHeader } from "@/components/ui";
import { requireModule } from "@/lib/auth/session";
import { formatDateTime } from "@/lib/format";
import { listOrg } from "@/lib/org";
import { addRecommendation, concludeCase, setCaseStatus, updateCase } from "@/modules/hr/disciplinary/actions";
import { ConcludeForm, EditCaseForm, RecommendationForm } from "@/modules/hr/disciplinary/components";
import { CASE_STATUSES, PARTICIPANT_ROLES, RESPONSES, formatHearing, hearingInputValue } from "@/modules/hr/disciplinary/constants";
import { getCase, getCaseBundle } from "@/modules/hr/disciplinary/queries";
import { hrModule } from "@/modules/hr/module";
import { currentEmployeeOptions } from "@/modules/hr/staff-queries/queries";
import { getMyEmployee } from "@/modules/me/queries";

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="mt-0.5 text-sm">{children || "—"}</dd>
    </div>
  );
}

const ROLE_ORDER = { staff: 0, member: 1, witness: 2 } as const;

export default async function CaseDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireModule(hrModule);
  const { id } = await params;
  const c = await getCase(id);
  if (!c) notFound();

  const [{ participants, recommendations, people }, { branches }, me] = await Promise.all([getCaseBundle(id), listOrg(), getMyEmployee()]);
  const branch = c.employees ? branches.find((b) => b.id === c.employees!.branch_id) : undefined;
  const isSubject = me?.id === c.employee_id;
  const canManage = !isSubject && !!branch && staff.permissions.hasForBranch("hr.manage", branch);
  const canConclude = !isSubject && !!branch && staff.permissions.hasForBranch("hr.approve", branch);
  const isOpen = c.status !== "concluded";
  const readsRecommendations = !isSubject;

  const byEmployee = new Map(people.filter((p) => p.employee_id).map((p) => [p.employee_id!, p]));
  const byStaff = new Map(people.filter((p) => p.staff_id).map((p) => [p.staff_id!, p.full_name]));
  const sorted = [...participants].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]);
  const options = canManage && isOpen ? await currentEmployeeOptions() : [];
  const s = CASE_STATUSES[c.status];
  const employeeName = c.employees ? `${c.employees.first_name} ${c.employees.last_name}` : "Employee";

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        title={c.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={s.tone}>{s.label}</Badge>
            <span>
              About {employeeName}
              {c.employees && ` (${c.employees.employee_no})`}
            </span>
          </span>
        }
        actions={
          <>
            {canManage && c.status === "pending" && (
              <ActionButton action={setCaseStatus.bind(null, c.id, "in_progress")} label="Mark in progress" variant="secondary" />
            )}
            {canManage && c.status === "in_progress" && (
              <ActionButton action={setCaseStatus.bind(null, c.id, "pending")} label="Back to pending" variant="secondary" />
            )}
            <ButtonLink href="/hr/disciplinary" variant="secondary">
              All cases
            </ButtonLink>
          </>
        }
      />

      <Card
        title="Hearing"
        actions={
          canManage &&
          isOpen && (
            <EditCaseForm
              action={updateCase.bind(null, c.id)}
              people={options}
              exclude={c.employee_id}
              existing={{
                title: c.title,
                description: c.description,
                hearing_at: hearingInputValue(c.hearing_at),
                venue: c.venue,
                member_ids: participants.filter((p) => p.role === "member").map((p) => p.employee_id),
                witness_ids: participants.filter((p) => p.role === "witness").map((p) => p.employee_id),
              }}
            />
          )
        }
      >
        <dl className="grid gap-4 sm:grid-cols-3">
          <Detail label="When">{formatHearing(c.hearing_at)}</Detail>
          <Detail label="Venue">{c.venue}</Detail>
          <Detail label="Related query">
            {c.staff_query_id && (
              <Link href={`/hr/queries/${c.staff_query_id}`} className="underline underline-offset-4">
                Open the query
              </Link>
            )}
          </Detail>
          <Detail label="Opened">
            {formatDateTime(c.created_at)} by {byStaff.get(c.created_by) ?? "HR"}
          </Detail>
        </dl>
        {c.description && <p className="mt-4 whitespace-pre-line text-sm text-zinc-700">{c.description}</p>}
      </Card>

      <Card title="Invited">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-zinc-200 text-zinc-500">
              <tr>
                <th className="py-2 pr-4 font-medium">Name</th>
                <th className="py-2 pr-4 font-medium">Role</th>
                <th className="py-2 pr-4 font-medium">Answer</th>
                <th className="py-2 font-medium">Note</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((p) => {
                const r = RESPONSES[p.response];
                const person = byEmployee.get(p.employee_id);
                return (
                  <tr key={p.id} className="border-b border-zinc-100 align-top last:border-0">
                    <td className="py-2 pr-4">
                      {person?.full_name ?? "Employee"} <span className="text-xs text-zinc-500">{person?.employee_no}</span>
                    </td>
                    <td className="py-2 pr-4">{PARTICIPANT_ROLES[p.role]}</td>
                    <td className="py-2 pr-4">
                      <Badge tone={r.tone}>{r.label}</Badge>
                    </td>
                    <td className="py-2 text-zinc-600">{p.response_note ?? "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {readsRecommendations && (
        <Card title="Recommendations" actions={canManage && isOpen && <RecommendationForm action={addRecommendation.bind(null, c.id)} />}>
          {recommendations.length === 0 ? (
            <EmptyState>No recommendations yet. Committee members add theirs from My HR.</EmptyState>
          ) : (
            <ul className="divide-y divide-zinc-100 text-sm">
              {recommendations.map((r) => (
                <li key={r.id} className="py-3">
                  <p className="text-xs text-zinc-500">
                    {byStaff.get(r.author_id) ?? "Committee member"}, {formatDateTime(r.created_at)}
                  </p>
                  <p className="mt-1 whitespace-pre-line">{r.recommendation}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <Card title="Conclusion" actions={canConclude && isOpen && <ConcludeForm action={concludeCase.bind(null, c.id)} />}>
        {c.status === "concluded" ? (
          <div className="space-y-2 text-sm">
            <p className="text-xs text-zinc-500">
              Concluded by {c.concluded_by ? (byStaff.get(c.concluded_by) ?? "the Head of HR") : "the Head of HR"} on {formatDateTime(c.concluded_at)}
            </p>
            {c.outcome && <p className="font-medium">{c.outcome}</p>}
            <p className="whitespace-pre-line text-zinc-800">{c.conclusion}</p>
          </div>
        ) : (
          <EmptyState>Not concluded yet. The Head of HR concludes the case after the hearing.</EmptyState>
        )}
      </Card>
    </div>
  );
}
