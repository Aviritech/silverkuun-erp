import "server-only";
import { dbFailure } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import type { QueryStatus } from "./constants";

export type QueryType = {
  id: string;
  name: string;
  description: string | null;
  deducts_pay: boolean;
  default_deduction_amount: string | null;
  is_active: boolean;
};

export type StaffQuery = {
  id: string;
  employee_id: string;
  query_type_id: string;
  subject: string;
  details: string | null;
  issued_by: string;
  issued_at: string;
  response_due_on: string | null;
  deduction_amount: string | null;
  deduction_month: string | null;
  status: QueryStatus;
  letter_path: string | null;
  letter_name: string | null;
  response_text: string | null;
  response_path: string | null;
  response_name: string | null;
  responded_at: string | null;
  outcome: string | null;
  closed_by: string | null;
  closed_at: string | null;
};

type EmployeeRef = { id: string; first_name: string; last_name: string; employee_no: string; branch_id: string; department_code: string };

export type StaffQueryRow = StaffQuery & { employees: EmployeeRef | null; query_types: { name: string } | null };

export type QueryPerson = { role: "employee" | "supervisor" | "issued_by" | "closed_by"; employee_id: string | null; staff_id: string | null; full_name: string; employee_no: string | null };

export type MyStaffQuery = {
  id: string;
  relation: "self" | "supervisor";
  employee_id: string;
  employee_name: string;
  employee_no: string;
  query_type_name: string;
  subject: string;
  details: string | null;
  issued_at: string;
  response_due_on: string | null;
  deduction_amount: string | null;
  deduction_month: string | null;
  status: QueryStatus;
  letter_path: string | null;
  letter_name: string | null;
  response_text: string | null;
  response_path: string | null;
  response_name: string | null;
  responded_at: string | null;
  outcome: string | null;
  closed_at: string | null;
};

export type PersonOption = { id: string; label: string; branch_id: string };

export async function listQueryTypes(): Promise<QueryType[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("query_types").select("*").order("name");
  if (error) throw dbFailure(error);
  return data as QueryType[];
}

export async function listStaffQueries(status?: QueryStatus): Promise<StaffQueryRow[]> {
  const supabase = await createClient();
  let q = supabase
    .from("staff_queries")
    .select("*, employees(id, first_name, last_name, employee_no, branch_id, department_code), query_types(name)")
    .order("issued_at", { ascending: false })
    .limit(500);
  if (status) q = q.eq("status", status);
  const { data, error } = await q;
  if (error) throw dbFailure(error);
  return data as unknown as StaffQueryRow[];
}

export async function getStaffQuery(id: string): Promise<{ query: StaffQueryRow; people: QueryPerson[] } | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("staff_queries")
    .select("*, employees(id, first_name, last_name, employee_no, branch_id, department_code), query_types(name)")
    .eq("id", id)
    .maybeSingle();
  if (error) throw dbFailure(error);
  if (!data) return null;
  const people = await supabase.rpc("staff_query_people", { p_query_id: id });
  if (people.error) throw dbFailure(people.error);
  return { query: data as unknown as StaffQueryRow, people: people.data as QueryPerson[] };
}

export async function listMyStaffQueries(): Promise<MyStaffQuery[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_staff_queries");
  if (error) throw dbFailure(error);
  return data as MyStaffQuery[];
}

/** Short-lived download links for files in the hr-documents bucket the signed-in user may read. */
export async function signedHrFileUrls(paths: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(paths.filter((p): p is string => Boolean(p)))];
  if (!unique.length) return new Map();
  const supabase = await createClient();
  const { data } = await supabase.storage.from("hr-documents").createSignedUrls(unique, 300);
  const out = new Map<string, string>();
  for (const item of data ?? []) if (item.path && item.signedUrl) out.set(item.path, item.signedUrl);
  return out;
}

/** Current employees the signed-in HR user can read, for choosing who a query or case is about and who follows it. */
export async function currentEmployeeOptions(): Promise<PersonOption[]> {
  const supabase = await createClient();
  const [employees, branches, departments] = await Promise.all([
    supabase
      .from("employees")
      .select("id, first_name, last_name, employee_no, branch_id, department_code")
      .in("status", ["probation", "active"])
      .order("first_name")
      .order("last_name"),
    supabase.from("branches").select("id, name"),
    supabase.from("departments").select("code, name"),
  ]);
  for (const r of [employees, branches, departments]) if (r.error) throw dbFailure(r.error);
  const branchName = new Map((branches.data as { id: string; name: string }[]).map((b) => [b.id, b.name]));
  const departmentName = new Map((departments.data as { code: string; name: string }[]).map((d) => [d.code, d.name]));
  return (employees.data as EmployeeRef[]).map((e) => ({
    id: e.id,
    branch_id: e.branch_id,
    label: `${e.first_name} ${e.last_name} (${e.employee_no}), ${departmentName.get(e.department_code) ?? e.department_code}, ${branchName.get(e.branch_id) ?? ""}`,
  }));
}
