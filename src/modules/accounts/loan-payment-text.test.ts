import { describe, expect, it } from "vitest";
import { loanPaymentText } from "./loan-payment-text";

describe("loanPaymentText", () => {
  const loan = { loan_no: "LN-IKJ-000011", member_name: "Elfrida Osinachi Nledo" };

  it("names the picked loan and borrower on a payout", () => {
    expect(loanPaymentText(loan, "loan_disbursement")).toEqual({
      counterparty: "Elfrida Osinachi Nledo",
      description: "Disbursement of loan LN-IKJ-000011 to Elfrida Osinachi Nledo",
    });
  });

  it("names the picked loan on a repayment", () => {
    expect(loanPaymentText(loan, "loan_repayment")).toEqual({
      counterparty: "Elfrida Osinachi Nledo",
      description: "Repayment on loan LN-IKJ-000011",
    });
  });
});
