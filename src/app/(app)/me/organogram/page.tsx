import { getCurrentStaff } from "@/lib/auth/session";
import { OrganogramView } from "@/modules/hr/organogram/organogram-view";

/** Open to every signed-in staff member, with or without an employee record. */
export default async function MyOrganogramPage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  await getCurrentStaff();
  const { branch = "" } = await searchParams;
  return <OrganogramView branch={branch} description="Who works where in Silverkuun, by department and seniority. You are highlighted." />;
}
