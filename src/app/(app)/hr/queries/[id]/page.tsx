import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { ActionButton } from "@/components/action-button";
import { Badge, ButtonLink, Card, EmptyState, PageHeader } from "@/components/ui";
import { requireModule } from "@/lib/auth/session";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { listOrg } from "@/lib/org";
import { createClient } from "@/lib/supabase/server";
import { getMyEmployee } from "@/modules/me/queries";
import { hrModule } from "@/modules/hr/module";
import { changeQueryDeduction, closeQuery, setQuerySupervisors, withdrawQuery } from "@/modules/hr/staff-queries/actions";
import { CloseQueryForm, DeductionForm, SupervisorsForm } from "@/modules/hr/staff-queries/components";
import { QUERY_STATUSES, monthLabel } from "@/modules/hr/staff-queries/constants";
import { currentEmployeeOptions, getStaffQuery, signedHrFileUrls } from "@/modules/hr/staff-queries/queries";

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="mt-0.5 text-sm">{children || "—"}</dd>
    </div>
  );
}

export default async function QueryDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireModule(hrModule);
  const { id } = await params;
  const found = await getStaffQuery(id);
  if (!found) notFound();
  const { query: q, people } = found;

  const [{ branches }, me] = await Promise.all([listOrg(), getMyEmployee()]);
  const branch = q.employees ? branches.find((b) => b.id === q.employees!.branch_id) : undefined;
  const isSelf = me?.id === q.employee_id;
  const canManage = !isSelf && !!branch && staff.permissions.hasForBranch("hr.manage", branch);
  const open = q.status === "issued" || q.status === "responded";

  const supabase = await createClient();
  const type = await supabase.from("query_types").select("deducts_pay").eq("id", q.query_type_id).maybeSingle();
  const deductsPay = Boolean(type.data?.deducts_pay);

  const files = await signedHrFileUrls([q.letter_path, q.response_path]);
  const supervisors = people.filter((p) => p.role === "supervisor");
  const nameOf = (role: string) => people.find((p) => p.role === role)?.full_name;
  const options = canManage && open ? (await currentEmployeeOptions()).filter((p) => p.id !== q.employee_id) : [];
  const s = QUERY_STATUSES[q.status];
  const employeeName = q.employees ? `${q.employees.first_name} ${q.employees.last_name}` : "Employee";

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        title={q.subject}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={s.tone}>{s.label}</Badge>
            <span>
              Query to {employeeName}
              {q.employees && ` (${q.employees.employee_no})`}, issued {formatDate(q.issued_at)}
            </span>
          </span>
        }
        actions={
          <>
            {canManage && open && (
              <ActionButton
                action={withdrawQuery.bind(null, q.id)}
                label="Withdraw"
                variant="danger"
                confirm="Withdraw this query? It stays on the file as withdrawn, and no deduction is taken."
              />
            )}
            <ButtonLink href="/hr/queries" variant="secondary">
              All queries
            </ButtonLink>
          </>
        }
      />

      <Card title="Query">
        <dl className="grid gap-4 sm:grid-cols-4">
          <Detail label="Type">{q.query_types?.name}</Detail>
          <Detail label="Issued by">{nameOf("issued_by")}</Detail>
          <Detail label="Respond by">{q.response_due_on && formatDate(q.response_due_on)}</Detail>
          <Detail label="Deduction">
            {q.deduction_amount ? `${formatMoney(q.deduction_amount)} from the ${monthLabel(q.deduction_month)} pay` : deductsPay ? "None" : "This type doesn't deduct pay"}
          </Detail>
          <Detail label="Query letter">
            {q.letter_path &&
              (files.get(q.letter_path) ? (
                <a href={files.get(q.letter_path)} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                  {q.letter_name ?? "Download"}
                </a>
              ) : (
                q.letter_name
              ))}
          </Detail>
        </dl>
        {q.details && <p className="mt-4 whitespace-pre-line text-sm text-zinc-700">{q.details}</p>}
      </Card>

      <Card title="Response">
        {q.responded_at ? (
          <div className="space-y-2 text-sm">
            <p className="text-xs text-zinc-500">Responded {formatDateTime(q.responded_at)}</p>
            {q.response_text && <p className="whitespace-pre-line text-zinc-800">{q.response_text}</p>}
            {q.response_path && files.get(q.response_path) && (
              <a href={files.get(q.response_path)} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                {q.response_name ?? "Attached document"}
              </a>
            )}
          </div>
        ) : (
          <EmptyState>{open ? "No response yet. The employee responds from My HR." : "There was no response."}</EmptyState>
        )}
      </Card>

      <Card
        title="Outcome"
        actions={
          canManage &&
          (open ? (
            <CloseQueryForm action={closeQuery.bind(null, q.id)} deductsPay={deductsPay} amount={q.deduction_amount} month={q.deduction_month} />
          ) : (
            q.status === "closed" &&
            deductsPay && <DeductionForm action={changeQueryDeduction.bind(null, q.id)} amount={q.deduction_amount} month={q.deduction_month} />
          ))
        }
      >
        {q.status === "closed" ? (
          <div className="space-y-2 text-sm">
            <p className="text-xs text-zinc-500">
              Closed by {nameOf("closed_by") ?? "HR"} on {formatDateTime(q.closed_at)}
            </p>
            <p className="whitespace-pre-line text-zinc-800">{q.outcome}</p>
            {q.deduction_amount && (
              <p className="text-zinc-600">
                {formatMoney(q.deduction_amount)} comes off the {monthLabel(q.deduction_month)} pay. It can change until that month&apos;s payroll is
                submitted.
              </p>
            )}
          </div>
        ) : q.status === "withdrawn" ? (
          <EmptyState>
            Withdrawn by {nameOf("closed_by") ?? "HR"} on {formatDateTime(q.closed_at)}.
          </EmptyState>
        ) : (
          <EmptyState>Not closed yet.</EmptyState>
        )}
      </Card>

      <Card
        title="Supervisors"
        actions={canManage && open && <SupervisorsForm action={setQuerySupervisors.bind(null, q.id)} people={options} selected={supervisors.map((p) => p.employee_id!)} />}
      >
        {supervisors.length === 0 ? (
          <EmptyState>Nobody else follows this query.</EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-100 text-sm">
            {supervisors.map((p) => (
              <li key={p.employee_id} className="py-2">
                {p.full_name} <span className="text-xs text-zinc-500">{p.employee_no}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
