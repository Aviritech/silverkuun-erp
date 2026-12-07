import "server-only";
import { cache } from "react";
import { notFound } from "next/navigation";
import { getCurrentStaff, type CurrentStaff } from "@/lib/auth/session";
import { dbFailure } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import type { Employee } from "@/modules/hr/queries";

/** The signed-in staff member's own employee record, made from their login the first time if HR hasn't entered them. */
export const getMyEmployee = cache(async (): Promise<Employee | null> => {
  const staff = await getCurrentStaff();
  const supabase = await createClient();
  const { data, error } = await supabase.from("employees").select("*").eq("staff_id", staff.id).maybeSingle();
  if (error) throw dbFailure(error);
  if (data) return data as Employee;

  // Logins made outside HR get a record from their login the first time, so everyone has the full "My HR" menu.
  const made = await supabase.rpc("ensure_my_employee_record");
  if (made.error) throw dbFailure(made.error);
  if (!made.data) return null;
  const again = await supabase.from("employees").select("*").eq("staff_id", staff.id).maybeSingle();
  if (again.error) throw dbFailure(again.error);
  return again.data as Employee | null;
});

/** For "My HR" pages that need an employee record. Returns 404 for logins that aren't linked to one. */
export async function requireMyEmployee(): Promise<{ staff: CurrentStaff; employee: Employee }> {
  const [staff, employee] = await Promise.all([getCurrentStaff(), getMyEmployee()]);
  if (!employee) notFound();
  return { staff, employee };
}
