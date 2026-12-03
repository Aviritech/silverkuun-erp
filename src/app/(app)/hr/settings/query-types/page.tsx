import { notFound } from "next/navigation";
import { ActionButton } from "@/components/action-button";
import { Badge, ButtonLink, Card, EmptyState, PageHeader } from "@/components/ui";
import { requireModule } from "@/lib/auth/session";
import { formatMoney } from "@/lib/format";
import { hrModule } from "@/modules/hr/module";
import { addQueryType, removeQueryType, setQueryTypeActive, updateQueryType } from "@/modules/hr/staff-queries/actions";
import { QueryTypeForm } from "@/modules/hr/staff-queries/components";
import { listQueryTypes } from "@/modules/hr/staff-queries/queries";

export default async function QueryTypesPage() {
  const staff = await requireModule(hrModule);
  if (!staff.permissions.has("hr.read")) notFound();
  const canEdit = staff.permissions.has("hr.config");
  const types = await listQueryTypes();

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title="Query types"
        description="The kinds of query HR issues. Types that deduct pay take a deduction from the month's payroll once the query is closed."
        actions={
          <ButtonLink href="/hr/settings" variant="secondary">
            All settings
          </ButtonLink>
        }
      />
      {canEdit && <QueryTypeForm action={addQueryType} />}
      <Card>
        {types.length === 0 ? (
          <EmptyState>No query types yet.</EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-100 text-sm">
            {types.map((t) => (
              <li key={t.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{t.name}</span>
                    {t.deducts_pay && <Badge tone="amber">Deducts pay</Badge>}
                    {!t.is_active && <Badge tone="gray">Not in use</Badge>}
                  </p>
                  {t.description && <p className="text-zinc-600">{t.description}</p>}
                  {t.deducts_pay && (
                    <p className="text-xs text-zinc-500">
                      {t.default_deduction_amount ? `Usual deduction ${formatMoney(t.default_deduction_amount)}` : "No usual amount; HR enters it on each query"}
                    </p>
                  )}
                </div>
                {canEdit && (
                  <div className="flex flex-wrap items-start gap-2">
                    <QueryTypeForm action={updateQueryType.bind(null, t.id)} existing={t} />
                    <ActionButton
                      action={setQueryTypeActive.bind(null, t.id, !t.is_active)}
                      label={t.is_active ? "Stop using" : "Use again"}
                      variant="secondary"
                    />
                    <ActionButton
                      action={removeQueryType.bind(null, t.id)}
                      label="Remove"
                      variant="danger"
                      confirm={`Remove ${t.name}? If it has been used on a query it is switched off instead, so old queries keep it.`}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
