import "server-only";
import { dbFailure } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import { POLICY_BUCKET } from "./constants";

export type Policy = {
  id: string;
  title: string;
  content: string | null;
  file_name: string | null;
  storage_path: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  version: number;
  is_active: boolean;
  created_by: string;
  created_at: string;
  updated_by: string;
  updated_at: string;
};

export type AcknowledgementCount = { acknowledged: number; staff_count: number };

export type PolicyAcknowledgementLine = {
  employee_id: string;
  full_name: string;
  employee_no: string;
  department_code: string;
  branch_id: string;
  acknowledged_at: string | null;
};

/** Policies the signed-in staff member can see: active ones for everyone, archived ones too for HR. */
export async function listPolicies(): Promise<Policy[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("policies").select("*").order("title");
  if (error) throw dbFailure(error);
  return data as Policy[];
}

export async function getPolicy(id: string): Promise<(Policy & { url?: string }) | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("policies").select("*").eq("id", id).maybeSingle();
  if (error) throw dbFailure(error);
  if (!data) return null;
  const policy = data as Policy;
  return { ...policy, url: await policyFileUrl(policy) };
}

export async function policyFileUrl(policy: Pick<Policy, "storage_path">): Promise<string | undefined> {
  if (!policy.storage_path) return undefined;
  const supabase = await createClient();
  const { data } = await supabase.storage.from(POLICY_BUCKET).createSignedUrl(policy.storage_path, 300);
  return data?.signedUrl;
}

export async function policyFileUrls(policies: Pick<Policy, "storage_path">[]): Promise<Map<string, string>> {
  const paths = policies.map((p) => p.storage_path).filter((p): p is string => !!p);
  if (paths.length === 0) return new Map();
  const supabase = await createClient();
  const { data } = await supabase.storage.from(POLICY_BUCKET).createSignedUrls(paths, 300);
  return new Map((data ?? []).filter((s) => s.path && s.signedUrl).map((s) => [s.path as string, s.signedUrl as string]));
}

/** Per policy: current employees in the branches the caller reads who acknowledged the current version, out of how many. */
export async function acknowledgementCounts(): Promise<Map<string, AcknowledgementCount>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("policy_acknowledgement_counts");
  if (error) throw dbFailure(error);
  return new Map(
    ((data ?? []) as ({ policy_id: string } & AcknowledgementCount)[]).map((r) => [
      r.policy_id,
      { acknowledged: r.acknowledged, staff_count: r.staff_count },
    ]),
  );
}

/** Every current employee HR can see, and when (if at all) they acknowledged the policy's current version. */
export async function policyAcknowledgements(policy: Pick<Policy, "id" | "version">): Promise<PolicyAcknowledgementLine[]> {
  const supabase = await createClient();
  const [employees, acks] = await Promise.all([
    supabase
      .from("employees")
      .select("id, first_name, last_name, employee_no, department_code, branch_id")
      .in("status", ["probation", "active"])
      .order("first_name")
      .order("last_name"),
    supabase.from("policy_acknowledgements").select("employee_id, acknowledged_at").eq("policy_id", policy.id).eq("policy_version", policy.version),
  ]);
  if (employees.error) throw dbFailure(employees.error);
  if (acks.error) throw dbFailure(acks.error);
  const when = new Map((acks.data ?? []).map((a) => [a.employee_id as string, a.acknowledged_at as string]));
  return (employees.data ?? []).map((e) => ({
    employee_id: e.id,
    full_name: `${e.first_name} ${e.last_name}`,
    employee_no: e.employee_no,
    department_code: e.department_code,
    branch_id: e.branch_id,
    acknowledged_at: when.get(e.id) ?? null,
  }));
}

/** The highest version of each policy the employee has acknowledged. */
export async function myAcknowledgedVersions(employeeId: string): Promise<Map<string, { version: number; at: string }>> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("policy_acknowledgements")
    .select("policy_id, policy_version, acknowledged_at")
    .eq("employee_id", employeeId);
  if (error) throw dbFailure(error);
  const out = new Map<string, { version: number; at: string }>();
  for (const a of data ?? []) {
    const seen = out.get(a.policy_id);
    if (!seen || a.policy_version > seen.version) out.set(a.policy_id, { version: a.policy_version, at: a.acknowledged_at });
  }
  return out;
}
