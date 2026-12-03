import { ActionButton } from "@/components/action-button";
import { Badge, ButtonLink, Card, EmptyState, PageHeader } from "@/components/ui";
import { requireModule } from "@/lib/auth/session";
import { hrModule } from "@/modules/hr/module";
import { addExitQuestion, setExitQuestionActive, updateExitQuestion } from "@/modules/hr/offboarding/actions";
import { ExitQuestionForm } from "@/modules/hr/offboarding/components";
import { listExitQuestions } from "@/modules/hr/offboarding/queries";

export default async function ExitQuestionsPage() {
  const staff = await requireModule(hrModule);
  const canEdit = staff.permissions.has("hr.config");
  const questions = await listExitQuestions();
  const nextOrder = Math.max(0, ...questions.map((q) => q.sort_order)) + 1;

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title="Exit questions"
        description="The questionnaire a leaver answers instead of an exit interview. Each resignation keeps the questions as they were when it was sent."
        actions={
          <ButtonLink href="/hr/settings" variant="secondary">
            HR settings
          </ButtonLink>
        }
      />
      {canEdit && <ExitQuestionForm action={addExitQuestion} defaultOrder={nextOrder} openLabel="Add a question" />}

      <Card title="Questions">
        {questions.length === 0 ? (
          <EmptyState>There are no exit questions.</EmptyState>
        ) : (
          <ol className="divide-y divide-zinc-100 text-sm">
            {questions.map((q) => (
              <li key={q.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className={q.is_active ? "" : "text-zinc-400"}>
                    <span className="tabular-nums text-zinc-500">{q.sort_order}.</span> {q.text}
                  </p>
                  {!q.is_active && (
                    <span className="mt-1 inline-block">
                      <Badge>Not asked</Badge>
                    </span>
                  )}
                </div>
                {canEdit && (
                  <div className="flex flex-wrap items-start gap-2">
                    <ExitQuestionForm action={updateExitQuestion.bind(null, q.id)} current={q} openLabel="Edit" />
                    <ActionButton
                      action={setExitQuestionActive.bind(null, q.id, !q.is_active)}
                      label={q.is_active ? "Stop asking" : "Ask again"}
                      variant="secondary"
                    />
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}
