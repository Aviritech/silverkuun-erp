import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { formatDate, formatDateTime } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { addOnboardingDocument, respondToOffer } from "@/modules/hr/onboarding/actions";
import { DocumentChecklist, FileLink } from "@/modules/hr/onboarding/checklist";
import { OnboardingDocumentForm, RespondForm } from "@/modules/hr/onboarding/components";
import { ONBOARDING_STATUSES, OPEN_ONBOARDING } from "@/modules/hr/onboarding/constants";
import { getMyOnboarding } from "@/modules/hr/onboarding/queries";
import { requireMyEmployee } from "@/modules/me/queries";

export default async function MyOnboardingPage() {
  const { employee } = await requireMyEmployee();
  const found = await getMyOnboarding(employee);

  if (!found) {
    return (
      <div className="max-w-4xl space-y-6">
        <PageHeader title="My onboarding" />
        <Card>
          <EmptyState>You have no onboarding. HR starts one when you join.</EmptyState>
        </Card>
      </div>
    );
  }

  const { onboarding: o, offerLetter, responseLetter, checklist } = found;
  if (!o.first_seen_at) {
    // Lets HR see the new hire has signed in and opened their offer.
    const supabase = await createClient();
    await supabase.rpc("mark_onboarding_seen", { p_case_id: o.id });
  }
  const isOpen = OPEN_ONBOARDING.includes(o.status);
  const s = ONBOARDING_STATUSES[o.status];
  const missing = checklist.filter((i) => i.documents.length === 0).map((i) => i.name);
  const names = [...missing, ...checklist.filter((i) => i.documents.length > 0).map((i) => i.name)];

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title="My onboarding"
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={s.tone}>{s.label === "Waiting for the new hire" ? "Waiting for your answer" : s.label}</Badge>
            <span>You start on {formatDate(o.start_date)}</span>
          </span>
        }
      />

      <Card title="Your offer">
        <div className="space-y-4 text-sm">
          {o.offer_message && <p className="whitespace-pre-line text-zinc-700">{o.offer_message}</p>}
          <p>
            Offer letter: <FileLink doc={offerLetter} />
          </p>
          {o.responded_at && (
            <p>
              You {o.status === "offer_declined" ? "declined" : "accepted"} the offer on {formatDateTime(o.responded_at)}
              {responseLetter && (
                <>
                  {" "}
                  with <FileLink doc={responseLetter} />
                </>
              )}
              .{o.response_note && <span className="block text-zinc-600">Your note: {o.response_note}</span>}
            </p>
          )}
          {isOpen && (
            <>
              <p className="text-zinc-600">
                Download the offer letter, sign it (or write your own letter), and upload it with your answer. You can change your
                answer until HR closes your onboarding.
              </p>
              <RespondForm action={respondToOffer.bind(null, o.id)} answered={!!o.responded_at} />
            </>
          )}
        </div>
      </Card>

      <Card title="Documents to upload" actions={isOpen && <OnboardingDocumentForm action={addOnboardingDocument.bind(null, o.id)} names={names} />}>
        <DocumentChecklist items={checklist} />
        {!isOpen && <p className="mt-3 text-sm text-zinc-500">Your onboarding is closed. To change your documents, ask HR.</p>}
      </Card>
    </div>
  );
}
