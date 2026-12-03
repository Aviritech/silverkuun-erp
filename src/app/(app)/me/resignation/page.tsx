import { ActionButton } from "@/components/action-button";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { formatDate, formatDateTime } from "@/lib/format";
import {
  acceptExitInterview,
  startExitQuestionnaire,
  submitExitQuestionnaire,
  submitResignation,
  withdrawResignation,
} from "@/modules/hr/offboarding/actions";
import { QuestionnaireForm, ResignationForm } from "@/modules/hr/offboarding/components";
import { formatLagosDateTime, OPEN_RESIGNATION, RESIGNATION_STATUSES, WITHDRAWABLE } from "@/modules/hr/offboarding/constants";
import { ResignationProgress } from "@/modules/hr/offboarding/progress";
import { getMyResignations } from "@/modules/hr/offboarding/queries";
import { requireMyEmployee } from "@/modules/me/queries";

type Mine = Awaited<ReturnType<typeof getMyResignations>>[number];

function Letter({ item }: { item: Mine }) {
  const r = item.resignation;
  return (
    <div className="space-y-2 text-sm">
      {r.letter_text && <p className="whitespace-pre-line rounded-lg bg-zinc-50 p-3 text-zinc-700">{r.letter_text}</p>}
      {item.letter && (
        <p>
          Uploaded letter:{" "}
          {item.letter.url ? (
            <a href={item.letter.url} target="_blank" rel="noreferrer" className="underline underline-offset-4">
              {item.letter.file_name}
            </a>
          ) : (
            item.letter.file_name
          )}
        </p>
      )}
    </div>
  );
}

function Current({ item }: { item: Mine }) {
  const r = item.resignation;
  const s = RESIGNATION_STATUSES[r.status];
  const questions = r.questions ?? [];
  return (
    <Card
      title="My resignation"
      actions={
        WITHDRAWABLE.includes(r.status) && (
          <ActionButton
            action={withdrawResignation.bind(null, r.id)}
            label="Withdraw resignation"
            variant="secondary"
            confirm="Withdraw your resignation? You stay on as before."
          />
        )
      }
    >
      <div className="space-y-5 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={s.tone}>{s.label}</Badge>
          <span className="text-zinc-500">Submitted {formatDateTime(r.submitted_at)}</span>
        </div>
        <ResignationProgress status={r.status} />

        <dl className="grid gap-4 sm:grid-cols-3">
          <div>
            <dt className="text-xs text-zinc-500">Last working day you proposed</dt>
            <dd>{formatDate(r.proposed_last_day)}</dd>
          </div>
          <div>
            <dt className="text-xs text-zinc-500">Last working day confirmed by HR</dt>
            <dd>{r.last_working_day ? formatDate(r.last_working_day) : "Not yet"}</dd>
          </div>
          {item.officers.length > 0 && (
            <div>
              <dt className="text-xs text-zinc-500">Clearing you</dt>
              <dd>{item.officers.map((o) => o.officer_name).join(", ")}</dd>
            </div>
          )}
        </dl>

        {r.status === "submitted" && (
          <div className="rounded-lg border border-zinc-200 p-4">
            <p>HR will arrange your exit interview. You can answer the exit questionnaire now instead, if you prefer.</p>
            <div className="mt-2">
              <ActionButton action={startExitQuestionnaire.bind(null, r.id)} label="Answer the exit questionnaire" variant="secondary" />
            </div>
          </div>
        )}

        {r.status === "exit_interview" && r.exit_mode === "interview" && (
          <div className="rounded-lg border border-zinc-200 p-4">
            <p>
              Your exit interview is on <span className="font-medium">{formatLagosDateTime(r.interview_at)}</span>
              {r.interview_venue && <> at {r.interview_venue}</>}.
            </p>
            <div className="mt-2">
              <ActionButton action={acceptExitInterview.bind(null, r.id)} label="Accept the interview" />
            </div>
          </div>
        )}

        {r.status === "exit_interview" && r.exit_mode === "questionnaire" && (
          <div className="rounded-lg border border-zinc-200 p-4">
            <p className="mb-2">Please answer the exit questionnaire ({questions.length} questions).</p>
            <QuestionnaireForm
              action={submitExitQuestionnaire.bind(null, r.id, questions.length)}
              questions={questions}
              openLabel="Answer the questions"
            />
          </div>
        )}

        {r.exit_mode === "interview" && r.interview_accepted_at && (
          <p className="text-zinc-600">
            You accepted the exit interview on {formatLagosDateTime(r.interview_at)}
            {r.interview_venue && <> at {r.interview_venue}</>}.
          </p>
        )}

        {r.answers && r.questions && (
          <details className="rounded-lg border border-zinc-200 p-4">
            <summary className="cursor-pointer font-medium">Your exit questionnaire answers</summary>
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
          </details>
        )}

        {r.status === "clearance" && <p className="text-zinc-600">You are being cleared: settle anything outstanding with the officers named above.</p>}
        {r.status === "cleared" && <p className="text-zinc-600">You have been cleared. HR will close your file.</p>}
        {r.status === "closing_scheduled" && (
          <p className="text-zinc-600">Your file closes after your last working day, {formatDate(r.last_working_day)}. Your ERP access ends then.</p>
        )}

        <div>
          <h3 className="mb-1 text-xs text-zinc-500">Your letter</h3>
          <Letter item={item} />
        </div>
      </div>
    </Card>
  );
}

export default async function MyResignationPage() {
  const { employee } = await requireMyEmployee();
  const mine = await getMyResignations(employee.id);
  const current = mine.find((m) => OPEN_RESIGNATION.includes(m.resignation.status));
  const past = mine.filter((m) => m !== current);
  const canResign = !current && ["probation", "active"].includes(employee.status);

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader title="Resignation" description="Resign, and follow your exit interview, clearance and the closing of your file." />

      {current ? (
        <Current item={current} />
      ) : (
        <Card title="Resign">
          {canResign ? (
            <div className="space-y-3 text-sm">
              <p className="text-zinc-600">
                Write or upload your resignation letter. HR then arranges an exit interview or questionnaire, confirms your last working day
                and has you cleared. You can withdraw it until HR has reviewed it and sent it for clearance.
              </p>
              <ResignationForm action={submitResignation} />
            </div>
          ) : (
            <EmptyState>You can&apos;t resign here because your employment has ended.</EmptyState>
          )}
        </Card>
      )}

      {past.length > 0 && (
        <Card title="Earlier resignations">
          <ul className="divide-y divide-zinc-100 text-sm">
            {past.map((m) => {
              const s = RESIGNATION_STATUSES[m.resignation.status];
              return (
                <li key={m.resignation.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>Submitted {formatDate(m.resignation.submitted_at)}</span>
                  <span className="flex items-center gap-2">
                    {m.resignation.completed_at && <span className="text-zinc-500">closed {formatDate(m.resignation.completed_at)}</span>}
                    {m.resignation.withdrawn_at && <span className="text-zinc-500">withdrawn {formatDate(m.resignation.withdrawn_at)}</span>}
                    <Badge tone={s.tone}>{s.label}</Badge>
                  </span>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}
