import "server-only";
import { dbFailure } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import { signedUrls } from "../onboarding/files";
import type { ResignationStatus } from "./constants";

export type ResignationCase = {
  id: string;
  employee_id: string;
  status: ResignationStatus;
  letter_text: string | null;
  letter_document_id: string | null;
  proposed_last_day: string | null;
  submitted_at: string;
  withdrawn_at: string | null;
  exit_mode: "interview" | "questionnaire" | null;
  interview_at: string | null;
  interview_venue: string | null;
  interview_accepted_at: string | null;
  questions: string[] | null;
  answers: string[] | null;
  questionnaire_submitted_at: string | null;
  last_working_day: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  clearance_requested_at: string | null;
  clearance_note: string | null;
  cleared_by: string | null;
  cleared_by_name: string | null;
  cleared_at: string | null;
  closed_by: string | null;
  close_requested_at: string | null;
  completed_at: string | null;
};

export type ResignationEmployee = {
  id: string;
  first_name: string;
  last_name: string;
  employee_no: string;
  branch_id: string;
  department_code: string;
  staff_id: string | null;
  status: string;
  hire_date: string;
};

export type ResignationRow = ResignationCase & { employees: ResignationEmployee | null };
export type ClearanceOfficer = { id: string; employee_id: string; officer_name: string };
export type ExitQuestion = { id: string; text: string; sort_order: number; is_active: boolean };

const EMPLOYEE_COLUMNS = "id, first_name, last_name, employee_no, branch_id, department_code, staff_id, status, hire_date";

export async function listResignations(): Promise<ResignationRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("resignation_cases")
    .select(`*, employees(${EMPLOYEE_COLUMNS})`)
    .order("submitted_at", { ascending: false })
    .limit(300);
  if (error) throw dbFailure(error);
  return data as unknown as ResignationRow[];
}

async function letterLink(documentId: string | null): Promise<{ file_name: string; url?: string } | null> {
  if (!documentId) return null;
  const supabase = await createClient();
  const { data } = await supabase.from("employee_documents").select("file_name, storage_path").eq("id", documentId).maybeSingle();
  if (!data) return null;
  const urls = await signedUrls([data.storage_path as string]);
  return { file_name: data.file_name as string, url: urls.get(data.storage_path as string) };
}

async function officersFor(caseId: string): Promise<ClearanceOfficer[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("resignation_clearance_officers")
    .select("id, employee_id, officer_name")
    .eq("case_id", caseId)
    .order("officer_name");
  if (error) throw dbFailure(error);
  return data as ClearanceOfficer[];
}

/** A resignation for HR: with the letter, the clearance officers and HR's review note. */
export async function getResignation(id: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("resignation_cases").select(`*, employees(${EMPLOYEE_COLUMNS})`).eq("id", id).maybeSingle();
  if (error) throw dbFailure(error);
  const row = data as unknown as ResignationRow | null;
  if (!row?.employees) return null;
  const { employees, ...resignation } = row;
  const [letter, officers, note] = await Promise.all([
    letterLink(resignation.letter_document_id),
    officersFor(id),
    supabase.from("resignation_review_notes").select("note").eq("case_id", id).maybeSingle(),
  ]);
  if (note.error) throw dbFailure(note.error);
  return { resignation, employee: employees, letter, officers, reviewNote: (note.data?.note as string | null) ?? null };
}

/** The signed-in employee's resignations, newest first, each with its officers and letter. */
export async function getMyResignations(employeeId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("resignation_cases")
    .select("*")
    .eq("employee_id", employeeId)
    .order("submitted_at", { ascending: false });
  if (error) throw dbFailure(error);
  const cases = data as ResignationCase[];
  return Promise.all(
    cases.map(async (c) => ({ resignation: c, letter: await letterLink(c.letter_document_id), officers: await officersFor(c.id) })),
  );
}

export type ClearanceCase = {
  id: string;
  status: ResignationStatus;
  employee_name: string;
  employee_no: string;
  branch_id: string;
  department_code: string;
  job_title: string;
  last_working_day: string | null;
  clearance_requested_at: string | null;
  clearance_note: string | null;
  cleared_by_name: string | null;
  cleared_at: string | null;
  completed_at: string | null;
};

export async function myClearanceCases(): Promise<ClearanceCase[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_clearance_cases");
  if (error) throw dbFailure(error);
  return (data ?? []) as ClearanceCase[];
}

export type OfficerChoice = { employee_id: string; full_name: string; department_code: string; branch_id: string };

export async function clearanceOfficerChoices(): Promise<OfficerChoice[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("clearance_officer_choices");
  if (error) throw dbFailure(error);
  return (data ?? []) as OfficerChoice[];
}

export async function listExitQuestions(): Promise<ExitQuestion[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("exit_questions")
    .select("id, text, sort_order, is_active")
    .order("sort_order")
    .order("created_at");
  if (error) throw dbFailure(error);
  return data as ExitQuestion[];
}
