import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { ActionButton } from "@/components/action-button";
import { Badge, ButtonLink, Card, PageHeader } from "@/components/ui";
import { requireModule } from "@/lib/auth/session";
import { formatDate, formatDateTime } from "@/lib/format";
import { listOrg } from "@/lib/org";
import { hrModule } from "@/modules/hr/module";
import { listDepartments } from "@/modules/hr/queries";
import { staffNames } from "@/modules/hr/onboarding/queries";
import {
  clearResignation,
  closeResignation,
  reviewResignation,
  scheduleExitInterview,
  sendExitQuestionnaire,
  sendToClearance,
} from "@/modules/hr/offboarding/actions";
import { ClearanceForm, ClearForm, InterviewForm, ReviewForm } from "@/modules/hr/offboarding/components";
import { formatLagosDateTime, RESIGNATION_STATUSES, today } from "@/modules/hr/offboarding/constants";
import { ResignationProgress } from "@/modules/hr/offboarding/progress";
import { clearanceOfficerChoices, getResignation } from "@/modules/hr/offboarding/queries";

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="mt-0.5 text-sm">{children || "—"}</dd>
    </div>
  );
}

export default async function ResignationDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireModule(hrModule);
  const { id } = await params;
  const found = await getResignation(id);
  if (!found) notFound();
  const { resignation: r, employee: e, letter, officers, reviewNote } = found;

  const [{ branches }, departments, names] = await Promise.all([
    listOrg(),
    listDepartments(),
    staffNames([r.reviewed_by, r.closed_by]),
  ]);
  const branch = branches.find((b) => b.id === e.branch_id);
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const departmentName = new Map(departments.map((d) => [d.code, d.name]));
  const isSelf = e.staff_id === staff.id;
  const canManage = !!branch && staff.permissions.hasForBranch("hr.manage", branch) && !isSelf;
  const canApprove = !!branch && staff.permissions.hasForBranch("hr.approve", branch) && !isSelf;

  const beforeClearance = ["submitted", "exit_interview", "hr_review"].includes(r.status);
  const canSendToClearance = canManage && ["hr_review", "clearance"].includes(r.status) && !!r.reviewed_at;
  const choices = canSendToClearance ? await clearanceOfficerChoices() : [];
  const people = choices
    .filter((c) => c.employee_id !== e.id)
    .map((c) => ({
      id: c.employee_id,
      label: `${c.full_name}, ${branchName.get(c.branch_id) ?? ""}`,
      group: departmentName.get(c.department_code) ?? c.department_code,
    }))
    // Accounts first: they usually clear leavers.
    .sort((a, b) => Number(b.group === "Accounts") - Number(a.group === "Accounts"));

  const now = today();
  const lastDay = r.last_working_day;
  const s = RESIGNATION_STATUSES[r.status];

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        title={`Resignation: ${e.first_name} ${e.last_name}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={s.tone}>{s.label}</Badge>
            <span>Submitted {formatDateTime(r.submitted_at)}</span>
          </span>
        }
        actions={
          <>
            <ButtonLink href={`/hr/employees/${e.id}`} variant="secondary">
              Employee record
            </ButtonLink>
            <ButtonLink href="/hr/offboarding" variant="secondary">
              All resignations
            </ButtonLink>
          </>
        }
      />
      <ResignationProgress status={r.status} />
      {isSelf && <p className="text-sm text-zinc-600">This is your own resignation; someone else in HR handles it.</p>}

      <Card title="Resignation">
        <dl className="grid gap-4 sm:grid-cols-3">
          <Detail label="Employee number">{e.employee_no}</Detail>
          <Detail label="Branch and department">
            {branch?.name}, {departmentName.get(e.department_code) ?? e.department_code}
          </Detail>
          <Detail label="Hired">{formatDate(e.hire_date)}</Detail>
          <Detail label="Proposed last working day">{formatDate(r.proposed_last_day)}</Detail>
          <Detail label="Uploaded letter">
            {letter &&
              (letter.url ? (
                <a href={letter.url} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                  {letter.file_name}
                </a>
              ) : (
                letter.file_name
              ))}
          </Detail>
          {r.withdrawn_at && <Detail label="Withdrawn">{formatDateTime(r.withdrawn_at)}</Detail>}
        </dl>
        {r.letter_text && <p className="mt-4 whitespace-pre-line rounded-lg bg-zinc-50 p-3 text-sm text-zinc-700">{r.letter_text}</p>}
      </Card>

      <Card title="Exit interview">
        <div className="space-y-4 text-sm">
          {r.exit_mode === "interview" && (
            <p>
              Interview on <span className="font-medium">{formatLagosDateTime(r.interview_at)}</span>
              {r.interview_venue && <> at {r.interview_venue}</>}.{" "}
              {r.interview_accepted_at ? `Accepted ${formatDateTime(r.interview_accepted_at)}.` : "Not accepted yet."}
            </p>
          )}
          {r.exit_mode === "questionnaire" && !r.answers && <p>The exit questionnaire has been sent; no answers yet.</p>}
          {r.answers && r.questions && (
            <div>
              <p className="text-zinc-500">Questionnaire answered {formatDateTime(r.questionnaire_submitted_at)}. Only HR sees these answers.</p>
              <ol className="mt-3 space-y-3">
                {r.questions.map((q, i) => (
                  <li key={i}>
                    <p className="text-zinc-500">
                      {i + 1}. {q}
                    </p>
                    <p className="whitespace-pre-line">{r.answers?.[i]}</p>
                  </li>
                ))}
              </ol>
            </div>
          )}
          {!r.exit_mode && <p className="text-zinc-500">Not arranged yet.</p>}
          {canManage && beforeClearance && (
            <div className="flex flex-wrap items-start gap-2">
              <InterviewForm action={scheduleExitInterview.bind(null, r.id)} rescheduling={r.exit_mode === "interview"} />
              <ActionButton
                action={sendExitQuestionnaire.bind(null, r.id)}
                label={r.exit_mode === "questionnaire" ? "Send the questionnaire again" : "Send the questionnaire"}
                variant="secondary"
                confirm={
                  r.answers
                    ? "Send the questionnaire again? Their earlier answers are cleared and they answer the current questions."
                    : "Send the exit questionnaire? It appears on their My HR resignation page."
                }
              />
            </div>
          )}
        </div>
      </Card>

      <Card title="HR review">
        <div className="space-y-3 text-sm">
          {r.reviewed_at ? (
            <dl className="grid gap-4 sm:grid-cols-3">
              <Detail label="Last working day">{formatDate(r.last_working_day)}</Detail>
              <Detail label="Reviewed by">
                {names.get(r.reviewed_by ?? "") ?? "—"}, {formatDate(r.reviewed_at)}
              </Detail>
              <Detail label="Note (HR only)">
                <span className="whitespace-pre-line">{reviewNote}</span>
              </Detail>
            </dl>
          ) : (
            <p className="text-zinc-500">Not reviewed yet.</p>
          )}
          {canManage && beforeClearance && (
            <ReviewForm action={reviewResignation.bind(null, r.id)} defaultDay={r.last_working_day ?? r.proposed_last_day} />
          )}
        </div>
      </Card>

      <Card title="Clearance">
        <div className="space-y-3 text-sm">
          {r.clearance_requested_at ? (
            <dl className="grid gap-4 sm:grid-cols-3">
              <Detail label="Clearance officers">{officers.map((o) => o.officer_name).join(", ")}</Detail>
              <Detail label="Sent">{formatDateTime(r.clearance_requested_at)}</Detail>
              <Detail label="Cleared">{r.cleared_at ? `${r.cleared_by_name ?? "—"}, ${formatDateTime(r.cleared_at)}` : "Not yet"}</Detail>
              {r.clearance_note && (
                <div className="sm:col-span-3">
                  <Detail label="Note">
                    <span className="whitespace-pre-line">{r.clearance_note}</span>
                  </Detail>
                </div>
              )}
            </dl>
          ) : (
            <p className="text-zinc-500">Not sent for clearance yet{r.reviewed_at ? "." : "; review the resignation first."}</p>
          )}
          <div className="flex flex-wrap items-start gap-2">
            {canSendToClearance && <ClearanceForm action={sendToClearance.bind(null, r.id)} people={people} chosen={officers.map((o) => o.employee_id)} />}
            {canManage && r.status === "clearance" && <ClearForm action={clearResignation.bind(null, r.id)} />}
          </div>
        </div>
      </Card>

      <Card title="Closing the file">
        <div className="space-y-3 text-sm">
          {r.status === "completed" && (
            <p>
              Closed {formatDateTime(r.completed_at)}
              {r.closed_by && <> (by {names.get(r.closed_by) ?? "—"})</>}. {e.first_name} is recorded as resigned from {formatDate(r.last_working_day)} and
              their ERP login is switched off.
            </p>
          )}
          {r.status === "closing_scheduled" && (
            <p>
              Closes overnight after the last working day, {formatDate(lastDay)}, set by {names.get(r.closed_by ?? "") ?? "—"}. Their ERP login stays on until
              then.
            </p>
          )}
          {["cleared", "closing_scheduled"].includes(r.status) &&
            (canApprove && lastDay ? (
              <div className="space-y-2">
                <p className="text-zinc-600">
                  Closing ends their employment: they are recorded as resigned on their last working day, their contract ends and their ERP login is
                  switched off.
                </p>
                <div className="flex flex-wrap gap-2">
                  {lastDay <= now && (
                    <ActionButton
                      action={closeResignation.bind(null, r.id, false)}
                      label="Close the file now"
                      variant="danger"
                      confirm={`Close ${e.first_name}'s file now? Their ERP login is switched off at once.`}
                    />
                  )}
                  {lastDay >= now && r.status === "cleared" && (
                    <ActionButton
                      action={closeResignation.bind(null, r.id, true)}
                      label="Close on the last working day"
                      variant={lastDay > now ? "danger" : "secondary"}
                      confirm={`Close ${e.first_name}'s file overnight after ${formatDate(lastDay)}? Their ERP login stays on until then.`}
                    />
                  )}
                </div>
              </div>
            ) : (
              r.status === "cleared" && <p className="text-zinc-500">Waiting for the Head of HR to close the file.</p>
            ))}
          {!["cleared", "closing_scheduled", "completed"].includes(r.status) && <p className="text-zinc-500">The file is closed once the employee is cleared.</p>}
        </div>
      </Card>
    </div>
  );
}
