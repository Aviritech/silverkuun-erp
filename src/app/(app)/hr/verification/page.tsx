import { notFound } from "next/navigation";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { requireModule } from "@/lib/auth/session";
import { formatDate } from "@/lib/format";
import { hrModule } from "@/modules/hr/module";
import { verificationSummary } from "@/modules/hr/verification/queries";

const DAYS = 30;

/** How the public staff verification page is being used. Counts only: who searched, and for whom, isn't kept. */
export default async function StaffVerificationPage() {
  const staff = await requireModule(hrModule);
  if (!staff.permissions.has("hr.read")) notFound();
  const days = await verificationSummary(DAYS);
  const total = days.reduce((n, d) => n + d.lookups, 0);

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title="Staff verification"
        description={
          <>
            Customers and banks can check that someone works here at <span className="font-mono">/verify</span>, by exact work
            email, phone number or full name. Below are the lookups of the last {DAYS} days. A run of &quot;no match&quot; from
            a handful of connections can mean someone is working through names.
          </>
        }
      />
      <Card title={`${total} ${total === 1 ? "lookup" : "lookups"} in the last ${DAYS} days`}>
        {days.length === 0 ? (
          <EmptyState>Nobody has used the verification page in the last {DAYS} days.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-zinc-200 text-zinc-500">
                <tr>
                  <th className="py-2 pr-4 font-medium">Day</th>
                  <th className="py-2 pr-4 text-right font-medium">Lookups</th>
                  <th className="py-2 pr-4 text-right font-medium">Current staff</th>
                  <th className="py-2 pr-4 text-right font-medium">Former staff</th>
                  <th className="py-2 pr-4 text-right font-medium">Shared name</th>
                  <th className="py-2 pr-4 text-right font-medium">No match</th>
                  <th className="py-2 text-right font-medium">Connections</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {days.map((d) => (
                  <tr key={d.day} className="border-b border-zinc-100 last:border-0">
                    <td className="py-2 pr-4">{formatDate(d.day)}</td>
                    <td className="py-2 pr-4 text-right">{d.lookups}</td>
                    <td className="py-2 pr-4 text-right">{d.found}</td>
                    <td className="py-2 pr-4 text-right">{d.former}</td>
                    <td className="py-2 pr-4 text-right">{d.ambiguous}</td>
                    <td className="py-2 pr-4 text-right">{d.not_found}</td>
                    <td className="py-2 text-right">{d.clients}</td>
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
