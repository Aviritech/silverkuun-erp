import type { LoanOption } from "./queries";

/** Beneficiary/payer and description prefilled for a loan payout or repayment. */
export function loanPaymentText(
  loan: Pick<LoanOption, "loan_no" | "member_name">,
  kind: "loan_disbursement" | "loan_repayment",
): { counterparty: string; description: string } {
  return {
    counterparty: loan.member_name,
    description:
      kind === "loan_repayment"
        ? `Repayment on loan ${loan.loan_no}`
        : `Disbursement of loan ${loan.loan_no} to ${loan.member_name}`,
  };
}
