import { notFound } from "next/navigation";
import { requireModule } from "@/lib/auth/session";
import { hrModule } from "@/modules/hr/module";
import { OrganogramView } from "@/modules/hr/organogram/organogram-view";

export default async function HrOrganogramPage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  const staff = await requireModule(hrModule);
  if (!staff.permissions.has("hr.read")) notFound();
  const { branch = "" } = await searchParams;
  return (
    <OrganogramView
      branch={branch}
      description="Everyone working here now, by department, in seniority tiers worked out from their job titles."
    />
  );
}
