import "server-only";
import { dbFailure } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";

export type MonthlyReport = {
  id: string;
  employee_id: string;
  period: string;
  title: string | null;
  summary: string | null;
  file_name: string;
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  submitted_at: string;
  updated_at: string;
  review_comment: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
};

export type ReportPerson = {
  id: string;
  full_name: string;
  employee_no: string;
  branch_id: string;
  department_code: string;
  status: "probation" | "active" | "resigned" | "terminated";
  is_me: boolean;
};

async function withUrls(reports: MonthlyReport[]): Promise<(MonthlyReport & { url?: string })[]> {
  if (reports.length === 0) return [];
  const supabase = await createClient();
  const { data } = await supabase.storage.from("hr-documents").createSignedUrls(reports.map((r) => r.storage_path), 300);
  const urls = new Map((data ?? []).filter((s) => s.path && s.signedUrl).map((s) => [s.path as string, s.signedUrl as string]));
  return reports.map((r) => ({ ...r, url: urls.get(r.storage_path) }));
}

export async function listMyReports(employeeId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("monthly_reports").select("*").eq("employee_id", employeeId).order("period", { ascending: false });
  if (error) throw dbFailure(error);
  return withUrls(data as MonthlyReport[]);
}

/** Reports for a month that the signed-in reviewer can see. `month` is "2026-11". */
export async function listReportsForMonth(month: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("monthly_reports")
    .select("*")
    .eq("period", `${month}-01`)
    .order("submitted_at", { ascending: false });
  if (error) throw dbFailure(error);
  return withUrls(data as MonthlyReport[]);
}

/** Everyone in the branches whose reports the signed-in staff member reviews: names and where they work only. */
export async function listReportPeople(): Promise<ReportPerson[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("monthly_report_people");
  if (error) throw dbFailure(error);
  return (data ?? []) as ReportPerson[];
}
