import "server-only";
import { dbFailure } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import type { OrganogramPerson } from "./tiers";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Every current employee, optionally for one branch. Names and jobs only; any active staff member may read it. */
export async function listOrganogram(branchId?: string): Promise<OrganogramPerson[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("organogram", { p_branch_id: branchId && UUID.test(branchId) ? branchId : null });
  if (error) throw dbFailure(error);
  return (data ?? []) as OrganogramPerson[];
}
