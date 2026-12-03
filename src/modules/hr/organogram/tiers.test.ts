import { describe, expect, it } from "vitest";
import { buildOrganogram, tierOf, type OrganogramPerson } from "./tiers";

describe("tierOf", () => {
  it.each([
    ["Managing Director", 0],
    ["MD/CEO", 0],
    ["Chief Technology Officer", 0],
    ["General Manager", 0],
    ["Head of HR", 1],
    ["HOD, Credit", 1],
    ["Branch Manager", 2],
    ["Regional Manager", 2],
    ["Supervisor", 3],
    ["Team Lead", 3],
    ["Operations Coordinator", 3],
    ["Account Officer", 4],
    ["Accountant", 4],
    ["Driver", 5],
    ["NYSC Corper", 5],
    ["Admin Assistant", 5],
  ])("puts %s in tier %i", (title, rank) => {
    expect(tierOf(title)).toBe(rank);
  });

  it("pushes assistants and deputies down a tier", () => {
    expect(tierOf("Deputy Head of HR")).toBe(2);
    expect(tierOf("Assistant Regional Manager")).toBe(3);
    expect(tierOf("Asst. Branch Manager")).toBe(3);
    // A deputy director is no longer leadership; with no other tier word they fall to the default.
    expect(tierOf("Deputy Director")).toBe(4);
  });

  it("matches whole words only", () => {
    expect(tierOf("Headquarters Clerk")).toBe(4);
    expect(tierOf("Leader")).toBe(4);
  });

  it("treats a missing title as staff", () => {
    expect(tierOf(null)).toBe(4);
    expect(tierOf("  ")).toBe(4);
  });
});

describe("buildOrganogram", () => {
  const person = (id: string, name: string, title: string, dept: string, deptName: string): OrganogramPerson => ({
    id,
    full_name: name,
    job_title: title,
    department_code: dept,
    department_name: deptName,
    branch_id: "b",
    branch_name: "Lagos",
    is_me: false,
  });

  it("groups by department, most senior tier first", () => {
    const out = buildOrganogram([
      person("1", "Zara Obi", "Account Officer", "credit", "Credit"),
      person("2", "Ade Bello", "Head of Credit", "credit", "Credit"),
      person("3", "Ife Ola", "Accountant", "accounts", "Accounts"),
      person("4", "Bayo Ade", "Account Officer", "credit", "Credit"),
    ]);
    expect(out.map((d) => d.name)).toEqual(["Accounts", "Credit"]);
    const credit = out[1];
    expect(credit.count).toBe(3);
    expect(credit.tiers.map((t) => t.label)).toEqual(["Heads of Department", "Officers & Staff"]);
    expect(credit.tiers[1].people.map((p) => p.full_name)).toEqual(["Bayo Ade", "Zara Obi"]);
  });
});
