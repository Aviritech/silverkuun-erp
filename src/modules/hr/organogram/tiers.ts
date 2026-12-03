/**
 * Seniority tiers for the organogram. Employees have no "reports to" link, so each department is laid out by what
 * their job title says (Director > Head > Manager > Supervisor > Officer > Assistant), as the old HR system did.
 */

export const TIERS = [
  { label: "Leadership", words: ["managing director", "md", "ceo", "chief", "director", "general manager", "gm", "coo", "cfo", "cto", "president", "chairman", "partner"] },
  { label: "Heads of Department", words: ["head", "hod"] },
  { label: "Managers", words: ["manager"] },
  { label: "Supervisors", words: ["supervisor", "coordinator", "lead"] },
  { label: "Officers & Staff", words: [] },
  { label: "Support & Trainees", words: ["assistant", "intern", "trainee", "nysc", "corper", "driver", "cleaner", "security", "messenger", "porter", "attendant"] },
] as const;

export type TierRank = 0 | 1 | 2 | 3 | 4 | 5;

const DEFAULT_TIER: TierRank = 4;

function matches(padded: string, rank: TierRank): boolean {
  return TIERS[rank].words.some((w) => padded.includes(` ${w} `));
}

/** The tier a job title belongs to. "Assistant", "deputy" or "asst" pushes a head or manager down one tier. */
export function tierOf(jobTitle: string | null | undefined): TierRank {
  if (!jobTitle || !jobTitle.trim()) return DEFAULT_TIER;
  const padded = ` ${jobTitle.toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim()} `;
  const junior = [" assistant ", " deputy ", " asst "].some((w) => padded.includes(w));
  if (matches(padded, 0) && !junior) return 0;
  if (matches(padded, 1)) return junior ? 2 : 1;
  if (matches(padded, 2)) return junior ? 3 : 2;
  if (matches(padded, 3)) return 3;
  if (matches(padded, 5)) return 5;
  return DEFAULT_TIER;
}

export type OrganogramPerson = {
  id: string;
  full_name: string;
  job_title: string;
  department_code: string;
  department_name: string;
  branch_id: string;
  branch_name: string;
  is_me: boolean;
};

export type OrganogramDepartment = {
  code: string;
  name: string;
  count: number;
  tiers: { rank: TierRank; label: string; people: OrganogramPerson[] }[];
};

/** Groups people by department (by name), then by tier, most senior first; within a tier by job title, then name. */
export function buildOrganogram(people: OrganogramPerson[]): OrganogramDepartment[] {
  const byDept = new Map<string, OrganogramPerson[]>();
  for (const p of people) {
    const list = byDept.get(p.department_code) ?? [];
    list.push(p);
    byDept.set(p.department_code, list);
  }
  const compare = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });
  return [...byDept.entries()]
    .map(([code, members]) => {
      const byTier = new Map<TierRank, OrganogramPerson[]>();
      for (const m of members) {
        const rank = tierOf(m.job_title);
        byTier.set(rank, [...(byTier.get(rank) ?? []), m]);
      }
      const tiers = [...byTier.entries()]
        .sort(([a], [b]) => a - b)
        .map(([rank, list]) => ({
          rank,
          label: TIERS[rank].label,
          people: list.sort((a, b) => compare(a.job_title, b.job_title) || compare(a.full_name, b.full_name)),
        }));
      return { code, name: members[0].department_name, count: members.length, tiers };
    })
    .sort((a, b) => compare(a.name, b.name));
}
