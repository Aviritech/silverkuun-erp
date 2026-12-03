import { notFound } from "next/navigation";
import { ActionButton } from "@/components/action-button";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { requireModule } from "@/lib/auth/session";
import { formatDate, formatDateTime } from "@/lib/format";
import { listOrg } from "@/lib/org";
import { hrModule } from "@/modules/hr/module";
import { setPolicyActive, updatePolicy } from "@/modules/hr/policies/actions";
import { EditPolicyForm } from "@/modules/hr/policies/components";
import { getPolicy, policyAcknowledgements } from "@/modules/hr/policies/queries";
import { listDepartments } from "@/modules/hr/queries";
import { staffNames } from "@/modules/hr/performance/queries";

export default async function PolicyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ show?: string }> }) {
  const staff = await requireModule(hrModule);
  if (!staff.permissions.has("hr.read") && !staff.permissions.has("hr.manage")) notFound();
  const { id } = await params;
  const { show } = await searchParams;
  const policy = await getPolicy(id);
  if (!policy) notFound();

  const [lines, departments, { branches }, names] = await Promise.all([
    policyAcknowledgements(policy),
    listDepartments(),
    listOrg(),
    staffNames([policy.updated_by]),
  ]);
  const departmentName = new Map(departments.map((d) => [d.code, d.name]));
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const done = lines.filter((l) => l.acknowledged_at).length;
  const onlyMissing = show === "missing";
  const shown = onlyMissing ? lines.filter((l) => !l.acknowledged_at) : lines;
  const canManage = staff.permissions.has("hr.manage");

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader
        title={policy.title}
        description={`Version ${policy.version} · last changed ${formatDate(policy.updated_at)}${names.get(policy.updated_by) ? ` by ${names.get(policy.updated_by)}` : ""}`}
        actions={
          canManage ? (
            policy.is_active ? (
              <ActionButton
                action={setPolicyActive.bind(null, policy.id, false)}
                label="Archive"
                variant="secondary"
                confirm="Archive this policy? Staff stop seeing it; acknowledgements are kept."
              />
            ) : (
              <ActionButton action={setPolicyActive.bind(null, policy.id, true)} label="Restore" variant="secondary" />
            )
          ) : undefined
        }
      />
      {!policy.is_active && <Badge tone="gray">Archived</Badge>}

      <Card title="Policy">
        <div className="space-y-4">
          {policy.content && <div className="whitespace-pre-wrap text-sm text-zinc-800">{policy.content}</div>}
          {policy.file_name && (
            <p className="text-sm">
              Document:{" "}
              {policy.url ? (
                <a href={policy.url} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                  {policy.file_name}
                </a>
              ) : (
                policy.file_name
              )}
            </p>
          )}
          {canManage && (
            <EditPolicyForm
              action={updatePolicy.bind(null, policy.id, policy.version)}
              policy={{ title: policy.title, content: policy.content, file_name: policy.file_name, version: policy.version }}
            />
          )}
        </div>
      </Card>

      <Card
        title={`Acknowledgements of version ${policy.version}: ${done} of ${lines.length}`}
        actions={
          <a href={onlyMissing ? "?" : "?show=missing"} className="text-sm underline underline-offset-4">
            {onlyMissing ? "Show everyone" : "Show only who hasn't"}
          </a>
        }
      >
        {shown.length === 0 ? (
          <EmptyState>{onlyMissing ? "Everyone has acknowledged this version." : "No current employees in your branches."}</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-zinc-200 text-zinc-500">
                <tr>
                  <th className="py-2 pr-4 font-medium">Name</th>
                  <th className="py-2 pr-4 font-medium">Employee no</th>
                  <th className="py-2 pr-4 font-medium">Department</th>
                  <th className="py-2 pr-4 font-medium">Branch</th>
                  <th className="py-2 font-medium">Acknowledged</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((l) => (
                  <tr key={l.employee_id} className="border-b border-zinc-100 last:border-0">
                    <td className="py-2 pr-4">{l.full_name}</td>
                    <td className="py-2 pr-4">{l.employee_no}</td>
                    <td className="py-2 pr-4">{departmentName.get(l.department_code) ?? l.department_code}</td>
                    <td className="py-2 pr-4">{branchName.get(l.branch_id) ?? "—"}</td>
                    <td className="py-2">{l.acknowledged_at ? formatDateTime(l.acknowledged_at) : <Badge tone="amber">Not yet</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
