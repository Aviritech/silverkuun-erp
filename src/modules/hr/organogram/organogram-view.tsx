import { Badge, Card, EmptyState, PageHeader, Select } from "@/components/ui";
import { listBranches } from "@/modules/administration/queries";
import { listOrganogram } from "./queries";
import { buildOrganogram, type OrganogramPerson } from "./tiers";

function PersonCard({ person, showBranch }: { person: OrganogramPerson; showBranch: boolean }) {
  return (
    <li
      className={
        person.is_me
          ? "rounded-lg border border-brand-400 bg-brand-50 px-3 py-2 ring-1 ring-brand-300"
          : "rounded-lg border border-zinc-200 bg-white px-3 py-2"
      }
    >
      <div className="flex items-center gap-2 text-sm font-medium text-ink">
        {person.full_name}
        {person.is_me && <Badge tone="amber">You</Badge>}
      </div>
      <div className="text-xs text-zinc-600">{person.job_title}</div>
      {showBranch && <div className="text-xs text-zinc-500">{person.branch_name}</div>}
    </li>
  );
}

/** The organogram, shared by the HR page and the My HR page. `branch` comes from the `?branch=` search param. */
export async function OrganogramView({ branch, description }: { branch: string; description: string }) {
  const [people, branches] = await Promise.all([listOrganogram(branch || undefined), listBranches()]);
  const branchName = branches.find((b) => b.id === branch)?.name;
  const departments = buildOrganogram(people);

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader
        title="Organogram"
        description={description}
        eyebrow={branchName ? `${branchName} branch` : "All branches"}
      />

      <form className="flex flex-wrap items-center gap-3" role="search">
        <div className="w-56">
          <Select name="branch" defaultValue={branch} aria-label="Branch">
            <option value="">All branches</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </div>
        <button type="submit" className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm">
          Show
        </button>
        <span className="text-sm text-zinc-600">
          {people.length} {people.length === 1 ? "person" : "people"} in {departments.length}{" "}
          {departments.length === 1 ? "department" : "departments"}
        </span>
      </form>

      {departments.length === 0 ? (
        <Card>
          <EmptyState>Nobody works here yet.</EmptyState>
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          {departments.map((d) => (
            <Card key={d.code} title={d.name} actions={<span className="text-sm text-zinc-500">{d.count}</span>}>
              <div className="space-y-4">
                {d.tiers.map((t) => (
                  <div key={t.rank}>
                    <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">{t.label}</h3>
                    <ul className="grid gap-2 sm:grid-cols-2">
                      {t.people.map((p) => (
                        <PersonCard key={p.id} person={p} showBranch={!branch} />
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
