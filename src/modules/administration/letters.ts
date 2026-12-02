import "server-only";
import { dbFailure } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import { signaturesFor } from "@/modules/signatures/queries";
import type { Contribution, Member, Plan } from "./queries";

/** The member's name as the letters write it: first, middle and last name, in capitals. */
export function letterName(m: Pick<Member, "first_name" | "middle_name" | "last_name">): string {
  return [m.first_name, m.middle_name, m.last_name].filter(Boolean).join(" ").toUpperCase();
}

export type LetterMember = Pick<
  Member,
  | "id"
  | "branch_id"
  | "membership_no"
  | "status"
  | "title"
  | "first_name"
  | "middle_name"
  | "last_name"
  | "address"
  | "bank_name"
  | "bank_account_no"
> & {
  /** The member-wide interest pay day. Moving to each plan (member_plans.interest_pay_day); see interestPayDay(). */
  interest_pay_day?: number | null;
};

// "*" rather than a column list, so the letters keep working whether the interest pay day sits on the member or,
// after the pay day moves to each plan, on the plan.
const MEMBER_FIELDS = "*";

/** The Branch Manager who signs the branch's letters, or null when the branch has none. */
export async function branchManagerName(branchId: string): Promise<string | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("branch_manager_name", { p_branch_id: branchId });
  if (error) throw dbFailure(error);
  return (data as string | null) ?? null;
}

export async function getLetterMember(memberId: string): Promise<LetterMember | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("members").select(MEMBER_FIELDS).eq("id", memberId).maybeSingle();
  if (error) throw dbFailure(error);
  return (data as LetterMember | null) ?? null;
}

/** A plan with its member, plan name, contributions and the Branch Manager, for its agreement letter or statement. */
export async function getPlanLetter(planId: string) {
  const supabase = await createClient();
  const { data: plan, error } = await supabase.from("member_plans").select("*").eq("id", planId).maybeSingle();
  if (error) throw dbFailure(error);
  if (!plan) return null;
  const p = plan as Plan & { member_id: string; branch_id: string; interest_pay_day?: number | null };

  const [member, type, contributions, manager] = await Promise.all([
    getLetterMember(p.member_id),
    supabase.from("plan_types").select("name").eq("code", p.plan_type).single(),
    supabase.from("contributions").select("*").eq("member_plan_id", planId).order("paid_on").order("recorded_at"),
    branchManagerName(p.branch_id),
  ]);
  for (const r of [type, contributions]) if (r.error) throw dbFailure(r.error);
  if (!member) return null;

  return {
    plan: p,
    planName: (type.data as { name: string }).name,
    member,
    contributions: (contributions.data ?? []) as Contribution[],
    manager,
  };
}

/** The day of the month a plan's interest is paid: the plan's own pay day, or the member's where plans have none. */
export function interestPayDay(plan: { interest_pay_day?: number | null }, member: LetterMember): number | null {
  return plan.interest_pay_day ?? member.interest_pay_day ?? null;
}

/** Contributions that still count: everything except reversals and the contributions they reverse. */
export function standingContributions(contributions: Contribution[]): Contribution[] {
  const reversed = new Set(contributions.filter((c) => c.reverses_id).map((c) => c.reverses_id));
  return contributions.filter((c) => c.kind !== "reversal" && !reversed.has(c.id));
}

/** A signature for the KYC form: an e-signature image when there is one, else just who signs and when. */
export type KycSignature = { name: string | null; date: string | null; imageUrl: string | null };

/**
 * Everything the printed KYC form needs: the member, their passport photograph (when one was uploaded as an image),
 * and the signatures recorded on their latest uploaded KYC form, the customer's and the account officer's.
 * The account officer is the staff member who signed it, or else the officer who prepared the file.
 */
export async function getKycLetter(memberId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("members").select("*").eq("id", memberId).maybeSingle();
  if (error) throw dbFailure(error);
  if (!data) return null;
  const member = data as Member;

  const { data: docs, error: docError } = await supabase
    .from("member_documents")
    .select("id, document_type, mime_type, storage_path, uploaded_at")
    .eq("member_id", memberId)
    .in("document_type", ["passport_photo", "kyc_form"])
    .order("uploaded_at", { ascending: false });
  if (docError) throw dbFailure(docError);
  const rows = (docs ?? []) as { id: string; document_type: string; mime_type: string; storage_path: string; uploaded_at: string }[];
  const photo = rows.find((d) => d.document_type === "passport_photo" && d.mime_type.startsWith("image/"));
  const kyc = rows.find((d) => d.document_type === "kyc_form");

  const [photoUrl, signatures] = await Promise.all([
    photo
      ? supabase.storage.from("member-documents").createSignedUrl(photo.storage_path, 300).then((r) => r.data?.signedUrl ?? null)
      : Promise.resolve(null),
    kyc ? signaturesFor("member_document_id", [kyc.id]).then((m) => m.get(kyc.id) ?? []) : Promise.resolve([]),
  ]);

  const customerSig = signatures.filter((s) => s.signer_role === "member").at(-1);
  const officerSig = signatures.filter((s) => s.signer_role === "staff").at(-1);
  const { data: names } = await supabase.rpc("staff_display_names", { p_ids: [member.created_by] });
  const preparedBy = ((names ?? []) as { id: string; full_name: string }[])[0]?.full_name ?? null;

  const customer: KycSignature = {
    name: customerSig?.signer_name ?? null,
    date: customerSig?.signed_at ?? null,
    imageUrl: customerSig?.url ?? null,
  };
  const officer: KycSignature = officerSig
    ? { name: officerSig.signer_name, date: officerSig.signed_at, imageUrl: officerSig.url }
    : { name: preparedBy, date: null, imageUrl: null };

  return { member, photoUrl, customer, officer, hasKycUpload: Boolean(kyc) };
}
