import "server-only";
import { dbFailure } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import { DOCUMENT_TYPES, type DocumentType } from "../constants";
import { answers, OPEN_ONBOARDING, type OnboardingStatus } from "./constants";
import { signedUrls } from "./files";

export type OnboardingCase = {
  id: string;
  employee_id: string;
  status: OnboardingStatus;
  start_date: string;
  offer_message: string | null;
  offer_letter_id: string;
  required_documents: string[];
  response_letter_id: string | null;
  response_note: string | null;
  responded_at: string | null;
  first_seen_at: string | null;
  hr_note: string | null;
  completed_by: string | null;
  completed_at: string | null;
  created_by: string;
  created_at: string;
};

export type OnboardingEmployee = {
  id: string;
  first_name: string;
  last_name: string;
  employee_no: string;
  branch_id: string;
  department_code: string;
  work_email: string | null;
  staff_id: string | null;
  status: string;
};

export type OnboardingRow = OnboardingCase & { employees: OnboardingEmployee | null };

export type FiledDocument = {
  id: string;
  document_type: DocumentType;
  label: string | null;
  file_name: string;
  storage_path: string;
  uploaded_at: string;
  uploaded_by: string;
  url?: string;
};

export type ChecklistItem = { name: string; documents: FiledDocument[] };

const EMPLOYEE_COLUMNS = "id, first_name, last_name, employee_no, branch_id, department_code, work_email, staff_id, status";

export async function listOnboardings(): Promise<OnboardingRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("onboarding_cases")
    .select(`*, employees(${EMPLOYEE_COLUMNS})`)
    .order("created_at", { ascending: false })
    .limit(300);
  if (error) throw dbFailure(error);
  return data as unknown as OnboardingRow[];
}

/** Staff on probation with no onboarding in progress: who HR can start an onboarding for. */
export async function onboardingCandidates(): Promise<OnboardingEmployee[]> {
  const supabase = await createClient();
  const [people, open] = await Promise.all([
    supabase.from("employees").select(EMPLOYEE_COLUMNS).eq("status", "probation").order("first_name").order("last_name"),
    supabase.from("onboarding_cases").select("employee_id").in("status", OPEN_ONBOARDING),
  ]);
  if (people.error) throw dbFailure(people.error);
  if (open.error) throw dbFailure(open.error);
  const busy = new Set((open.data ?? []).map((r) => r.employee_id as string));
  return (people.data as OnboardingEmployee[]).filter((e) => !busy.has(e.id));
}

async function documentsFor(employeeId: string): Promise<FiledDocument[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("employee_documents")
    .select("id, document_type, label, file_name, storage_path, uploaded_at, uploaded_by")
    .eq("employee_id", employeeId)
    .order("uploaded_at");
  if (error) throw dbFailure(error);
  const docs = data as FiledDocument[];
  const urls = await signedUrls(docs.map((d) => d.storage_path));
  return docs.map((d) => ({ ...d, url: urls.get(d.storage_path) }));
}

/** Each document HR asked for, with what is on the file for it. */
export function checklist(required: string[], docs: FiledDocument[]): ChecklistItem[] {
  return required.map((name) => ({
    name,
    documents: docs.filter((d) => answers(name, d, DOCUMENT_TYPES[d.document_type])),
  }));
}

export type OnboardingDetail = {
  onboarding: OnboardingCase;
  employee: OnboardingEmployee;
  documents: FiledDocument[];
  offerLetter: FiledDocument | undefined;
  responseLetter: FiledDocument | undefined;
  checklist: ChecklistItem[];
};

async function detail(onboarding: OnboardingCase, employee: OnboardingEmployee): Promise<OnboardingDetail> {
  const documents = await documentsFor(employee.id);
  return {
    onboarding,
    employee,
    documents,
    offerLetter: documents.find((d) => d.id === onboarding.offer_letter_id),
    responseLetter: documents.find((d) => d.id === onboarding.response_letter_id),
    checklist: checklist(onboarding.required_documents, documents),
  };
}

export async function getOnboarding(id: string): Promise<OnboardingDetail | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("onboarding_cases").select(`*, employees(${EMPLOYEE_COLUMNS})`).eq("id", id).maybeSingle();
  if (error) throw dbFailure(error);
  const row = data as unknown as OnboardingRow | null;
  if (!row?.employees) return null;
  const { employees, ...onboarding } = row;
  return detail(onboarding, employees);
}

/** The signed-in employee's latest onboarding, if they have one. */
export async function getMyOnboarding(employee: OnboardingEmployee): Promise<OnboardingDetail | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("onboarding_cases")
    .select("*")
    .eq("employee_id", employee.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw dbFailure(error);
  if (!data) return null;
  return detail(data as OnboardingCase, employee);
}

export async function staffNames(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  if (unique.length === 0) return new Map();
  const supabase = await createClient();
  const { data } = await supabase.rpc("staff_display_names", { p_ids: unique });
  return new Map(((data ?? []) as { id: string; full_name: string }[]).map((s) => [s.id, s.full_name]));
}
