import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Badge, ButtonLink, Card, PageHeader } from "@/components/ui";
import { requireModule } from "@/lib/auth/session";
import { formatDate, formatDateTime } from "@/lib/format";
import { listOrg } from "@/lib/org";
import { DOCUMENT_TYPES } from "@/modules/hr/constants";
import { hrModule } from "@/modules/hr/module";
import { finishOnboarding, updateOnboarding } from "@/modules/hr/onboarding/actions";
import { DocumentChecklist, FileLink } from "@/modules/hr/onboarding/checklist";
import { EditOnboardingForm, FinishOnboardingForm } from "@/modules/hr/onboarding/components";
import { ONBOARDING_STATUSES, OPEN_ONBOARDING } from "@/modules/hr/onboarding/constants";
import { getOnboarding, staffNames } from "@/modules/hr/onboarding/queries";

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="mt-0.5 text-sm">{children || "—"}</dd>
    </div>
  );
}

export default async function OnboardingDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireModule(hrModule);
  const { id } = await params;
  const found = await getOnboarding(id);
  if (!found) notFound();
  const { onboarding: o, employee: e, documents, offerLetter, responseLetter, checklist } = found;

  const [{ branches }, names] = await Promise.all([listOrg(), staffNames([o.created_by, o.completed_by])]);
  const branch = branches.find((b) => b.id === e.branch_id);
  const isOpen = OPEN_ONBOARDING.includes(o.status);
  const canManage = !!branch && staff.permissions.hasForBranch("hr.manage", branch) && e.staff_id !== staff.id;
  const s = ONBOARDING_STATUSES[o.status];
  const requested = new Set(checklist.flatMap((i) => i.documents.map((d) => d.id)));
  const otherUploads = documents.filter(
    (d) => !requested.has(d.id) && d.id !== o.offer_letter_id && d.id !== o.response_letter_id && d.uploaded_by === e.staff_id,
  );

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        title={`Onboarding: ${e.first_name} ${e.last_name}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={s.tone}>{s.label}</Badge>
            <span>Starts {formatDate(o.start_date)}</span>
          </span>
        }
        actions={
          <>
            <ButtonLink href={`/hr/employees/${e.id}`} variant="secondary">
              Employee record
            </ButtonLink>
            <ButtonLink href="/hr/onboarding" variant="secondary">
              All onboarding
            </ButtonLink>
          </>
        }
      />

      {canManage && isOpen && (
        <div className="flex flex-wrap items-start gap-2">
          <EditOnboardingForm action={updateOnboarding.bind(null, o.id, e.id)} current={o} />
          {o.status === "offer_accepted" && <FinishOnboardingForm action={finishOnboarding.bind(null, o.id, true)} complete />}
          <FinishOnboardingForm action={finishOnboarding.bind(null, o.id, false)} complete={false} />
        </div>
      )}
      {o.status === "offer_declined" && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          The new hire declined the offer. They can still change their answer while the onboarding is open. If they won&apos;t be
          joining, cancel the onboarding and{" "}
          <Link href={`/hr/employees/${e.id}`} className="underline underline-offset-4">
            record the exit on their employee record
          </Link>
          .
        </p>
      )}
      {!e.staff_id && isOpen && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {e.first_name} has no ERP login yet, so they can&apos;t see the offer.{" "}
          <Link href={`/hr/employees/${e.id}`} className="underline underline-offset-4">
            Create their login
          </Link>{" "}
          and give them their temporary password.
        </p>
      )}

      <Card title="Offer">
        <dl className="grid gap-4 sm:grid-cols-3">
          <Detail label="Employee number">{e.employee_no}</Detail>
          <Detail label="Branch">{branch?.name}</Detail>
          <Detail label="Sign-in email">{e.work_email}</Detail>
          <Detail label="Offer letter">
            <FileLink doc={offerLetter} />
          </Detail>
          <Detail label="Started by">
            {names.get(o.created_by) ?? "—"}, {formatDate(o.created_at)}
          </Detail>
          <Detail label="First opened by the new hire">{o.first_seen_at ? formatDateTime(o.first_seen_at) : "Not yet"}</Detail>
        </dl>
        {o.offer_message && <p className="mt-4 whitespace-pre-line text-sm text-zinc-700">{o.offer_message}</p>}
      </Card>

      <Card title="The new hire's answer">
        {o.responded_at ? (
          <dl className="grid gap-4 sm:grid-cols-3">
            <Detail label="Answer">{o.status === "offer_declined" ? "Declined" : "Accepted"}</Detail>
            <Detail label="Answered">{formatDateTime(o.responded_at)}</Detail>
            <Detail label="Signed letter">
              <FileLink doc={responseLetter} />
            </Detail>
            {o.response_note && (
              <div className="sm:col-span-3">
                <Detail label="Note">
                  <span className="whitespace-pre-line">{o.response_note}</span>
                </Detail>
              </div>
            )}
          </dl>
        ) : (
          <p className="text-sm text-zinc-500">No answer yet.</p>
        )}
      </Card>

      <Card title="Documents asked for">
        <DocumentChecklist items={checklist} />
        {otherUploads.length > 0 && (
          <div className="mt-4">
            <h3 className="text-sm font-medium">Other documents they uploaded</h3>
            <ul className="mt-1 space-y-1 text-sm">
              {otherUploads.map((d) => (
                <li key={d.id}>
                  {d.label ?? DOCUMENT_TYPES[d.document_type]}: <FileLink doc={d} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      {o.completed_at && (
        <Card title={o.status === "completed" ? "Completed" : "Cancelled"}>
          <dl className="grid gap-4 sm:grid-cols-3">
            <Detail label="By">{names.get(o.completed_by ?? "") ?? "—"}</Detail>
            <Detail label="On">{formatDateTime(o.completed_at)}</Detail>
            <Detail label="Note">{o.hr_note}</Detail>
          </dl>
        </Card>
      )}
    </div>
  );
}
