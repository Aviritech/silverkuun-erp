import { describe, expect, it } from "vitest";
import {
  headcountByDepartment,
  leaveSummary,
  monthlyJoinersAndLeavers,
  monthsBefore,
  payrollCostByDepartment,
  performance,
  turnover,
  type AnalyticsEmployee,
} from "./compute";

const name = (code: string) => ({ hr: "Human Resources", credit: "Credit", accounts: "Accounts" })[code] ?? code;
const TODAY = "2026-12-03";

let n = 0;
function emp(department: string, hire: string, exit: string | null = null, status?: AnalyticsEmployee["status"]): AnalyticsEmployee {
  n += 1;
  return {
    id: `e${n}`,
    first_name: `First${n}`,
    last_name: `Last${n}`,
    department_code: department,
    status: status ?? (exit ? "resigned" : "active"),
    hire_date: hire,
    exit_date: exit,
  };
}

describe("monthsBefore", () => {
  it("clamps to the end of a shorter month", () => {
    expect(monthsBefore("2026-03-31", 1)).toBe("2026-02-28");
    expect(monthsBefore("2026-12-03", 12)).toBe("2025-12-03");
  });
});

describe("headcount and turnover", () => {
  const staff = [
    emp("credit", "2020-01-01"),
    emp("credit", "2021-06-01"),
    emp("credit", "2019-01-01", "2026-05-31"), // left this year
    emp("hr", "2024-01-01"),
    emp("hr", "2026-11-15", null, "probation"), // joined this year
    emp("accounts", "2018-01-01", "2024-01-01"), // left long ago: not in the window
  ];

  it("counts current staff per department, largest first", () => {
    expect(headcountByDepartment(staff, name)).toEqual([
      { key: "credit", label: "Credit", value: 2 },
      { key: "hr", label: "Human Resources", value: 2 },
    ]);
  });

  it("works out attrition against the average headcount, and retention of the people here a year ago", () => {
    const t = turnover(staff, TODAY, name);
    // A year ago: 4 employed (3 credit, 1 hr). Today: 4. One leaver: 1 / 4 = 25%.
    expect(t.attritionRate).toBe(25);
    // Of the 4 here a year ago, 3 are still here.
    expect(t.retentionRate).toBe(75);
    expect(t.leavers).toBe(1);
    expect(t.joiners).toBe(1);
    expect(t.byDepartment[0]).toMatchObject({ key: "credit", value: 40, note: "1 left" });
    expect(t.averageTenureYears).toBeGreaterThan(3);
  });

  it("has no rates when nobody worked here", () => {
    const t = turnover([], TODAY, name);
    expect(t.attritionRate).toBeNull();
    expect(t.retentionRate).toBeNull();
    expect(t.averageTenureYears).toBeNull();
  });

  it("gives twelve months of joiners and leavers ending this month", () => {
    const points = monthlyJoinersAndLeavers(staff, TODAY);
    expect(points).toHaveLength(12);
    expect(points[0].month).toBe("2026-01");
    expect(points[0].label).toBe("Jan 26");
    expect(points[11]).toMatchObject({ month: "2026-12", label: "Dec" });
    expect(points.find((p) => p.month === "2026-11")?.joined).toBe(1);
    expect(points.find((p) => p.month === "2026-05")?.left).toBe(1);
  });
});

describe("performance", () => {
  const ada = emp("credit", "2020-01-01");
  const bola = emp("credit", "2020-01-01");
  const chi = emp("hr", "2020-01-01");
  const gone = emp("hr", "2020-01-01", "2026-06-01");
  const people = [ada, bola, chi, gone];

  it("averages finished reviews by department and ranks current staff by their latest score", () => {
    const p = performance(
      [
        { employee_id: ada.id, status: "acknowledged", overall_score: "3.00", period_end: "2026-03-31" },
        { employee_id: ada.id, status: "submitted", overall_score: "4.50", period_end: "2026-09-30" },
        { employee_id: bola.id, status: "acknowledged", overall_score: "4.00", period_end: "2026-09-30" },
        { employee_id: chi.id, status: "draft", overall_score: null, period_end: "2026-09-30" },
        { employee_id: gone.id, status: "acknowledged", overall_score: "5.00", period_end: "2026-03-31" },
        { employee_id: bola.id, status: "acknowledged", overall_score: "1.00", period_end: "2025-01-31" }, // too old
      ],
      [{ status: "completed" }, { status: "open" }, { status: "open" }, { status: "cancelled" }],
      people,
      TODAY,
      name,
    );
    expect(p.byDepartment).toEqual([
      { key: "hr", label: "Human Resources", value: 5, note: "1 reviews" },
      { key: "credit", label: "Credit", value: 3.83, note: "3 reviews" },
    ]);
    // The leaver is left out; Ada's latest review counts, not her earlier one.
    expect(p.topPerformers.map((t) => [t.employeeId, t.score])).toEqual([
      [ada.id, 4.5],
      [bola.id, 4],
    ]);
    expect(p.reviewsInDraft).toBe(1);
    expect(p.awaitingAcknowledgement).toBe(1);
    expect(p.goalCompletionRate).toBe(33.3);
  });
});

describe("payroll cost and leave", () => {
  it("adds gross pay and employer pension per department", () => {
    const cost = payrollCostByDepartment(
      [
        { department_code: "credit", gross: "100000.00", pension_employer: "10000.00" },
        { department_code: "credit", gross: "50000.00", pension_employer: "5000.00" },
        { department_code: "hr", gross: "80000", pension_employer: "8000" },
      ],
      name,
    );
    expect(cost.total).toBe(253000);
    expect(cost.byDepartment[0]).toEqual({ key: "credit", label: "Credit", value: 165000, note: "2 paid" });
  });

  it("totals this year's leave by type and averages it over current staff", () => {
    const staff = [emp("credit", "2020-01-01"), emp("credit", "2020-01-01"), emp("hr", "2020-01-01")];
    const s = leaveSummary(
      [
        { employee_id: staff[0].id, department_code: "credit", leave_type_id: "annual", days: 10, start_date: "2026-04-01" },
        { employee_id: staff[1].id, department_code: "credit", leave_type_id: "sick", days: 3, start_date: "2026-07-01" },
        { employee_id: staff[1].id, department_code: "credit", leave_type_id: "annual", days: 5, start_date: "2025-12-20" }, // last year
      ],
      staff,
      "2026",
      (id) => ({ annual: "Annual leave", sick: "Sick leave" })[id] ?? id,
      name,
    );
    expect(s.totalDays).toBe(13);
    expect(s.byType).toEqual([
      { key: "annual", label: "Annual leave", value: 10 },
      { key: "sick", label: "Sick leave", value: 3 },
    ]);
    expect(s.averageByDepartment).toEqual([
      { key: "credit", label: "Credit", value: 6.5, note: "2 staff" },
      { key: "hr", label: "Human Resources", value: 0, note: "1 staff" },
    ]);
  });
});
