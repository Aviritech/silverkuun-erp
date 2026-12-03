import "server-only";
import { dbFailure } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import type { CaseStatus, ParticipantResponse, ParticipantRole } from "./constants";

export type DisciplinaryCase = {
  id: string;
  employee_id: string;
  staff_query_id: string | null;
  title: string;
  description: string | null;
  hearing_at: string | null;
  venue: string | null;
  status: CaseStatus;
  outcome: string | null;
  conclusion: string | null;
  concluded_by: string | null;
  concluded_at: string | null;
  created_by: string;
  created_at: string;
};

export type CaseRow = DisciplinaryCase & {
  employees: { id: string; first_name: string; last_name: string; employee_no: string; branch_id: string; department_code: string } | null;
};

export type Participant = {
  id: string;
  case_id: string;
  employee_id: string;
  role: ParticipantRole;
  response: ParticipantResponse;
  response_note: string | null;
  responded_at: string | null;
  invited_at: string;
};

export type Recommendation = { id: string; case_id: string; author_id: string; recommendation: string; created_at: string };

export type CasePerson = { staff_id: string | null; employee_id: string | null; full_name: string; employee_no: string | null };

export type MyHearing = {
  id: string;
  employee_id: string;
  employee_name: string;
  title: string;
  description: string | null;
  hearing_at: string | null;
  venue: string | null;
  status: CaseStatus;
  outcome: string | null;
  conclusion: string | null;
  concluded_at: string | null;
  my_role: ParticipantRole;
  my_response: ParticipantResponse;
  my_response_note: string | null;
};

export type CaseBundle = {
  participants: Participant[];
  /** Empty for people who may not read them (RLS). */
  recommendations: Recommendation[];
  people: CasePerson[];
};

export async function listCases(): Promise<CaseRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("disciplinary_cases")
    .select("*, employees(id, first_name, last_name, employee_no, branch_id, department_code)")
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw dbFailure(error);
  return data as unknown as CaseRow[];
}

export async function getCase(id: string): Promise<CaseRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("disciplinary_cases")
    .select("*, employees(id, first_name, last_name, employee_no, branch_id, department_code)")
    .eq("id", id)
    .maybeSingle();
  if (error) throw dbFailure(error);
  return data as unknown as CaseRow | null;
}

/** Who is on the case, the recommendations (if the caller may read them) and everyone's names. */
export async function getCaseBundle(caseId: string): Promise<CaseBundle> {
  const supabase = await createClient();
  const [participants, recommendations, people] = await Promise.all([
    supabase.from("disciplinary_participants").select("*").eq("case_id", caseId).order("invited_at"),
    supabase.from("disciplinary_recommendations").select("*").eq("case_id", caseId).order("created_at"),
    supabase.rpc("disciplinary_case_people", { p_case_id: caseId }),
  ]);
  for (const r of [participants, recommendations, people]) if (r.error) throw dbFailure(r.error);
  return {
    participants: participants.data as Participant[],
    recommendations: recommendations.data as Recommendation[],
    people: people.data as CasePerson[],
  };
}

export async function listMyHearings(): Promise<MyHearing[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_hearings");
  if (error) throw dbFailure(error);
  return data as MyHearing[];
}

/** Open (not withdrawn) queries for linking to a case, with who they were issued to. */
export async function linkableQueries(): Promise<{ id: string; employee_id: string; subject: string; issued_at: string }[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("staff_queries")
    .select("id, employee_id, subject, issued_at")
    .neq("status", "withdrawn")
    .order("issued_at", { ascending: false })
    .limit(500);
  if (error) throw dbFailure(error);
  return data as { id: string; employee_id: string; subject: string; issued_at: string }[];
}
