import { describe, expect, it } from "vitest";
import { PermissionSet } from "@/lib/auth/permissions";
import { modules, visibleModules } from "./registry";

const grant = (permission_code: string) => ({ permission_code, branch_id: null, region_id: null });

describe("visibleModules", () => {
  it("shows only modules the staff member may open", () => {
    const visible = visibleModules(new PermissionSet([grant("module.administration")]));
    expect(visible.map((m) => m.department)).toEqual(["administration"]);
  });

  it("hides nav links that need a permission the staff member lacks", () => {
    const visible = visibleModules(new PermissionSet([grant("module.internal_audit")]));
    expect(visible[0].nav.map((n) => n.label)).toEqual(["Overview", "Exceptions", "Customer register", "Branch reports"]);
  });

  it("gives System Administrators their own module, and HR officers theirs", () => {
    const admin = visibleModules(new PermissionSet([grant("module.system"), grant("staff.read"), grant("system.manage")]));
    expect(admin.map((m) => m.department)).toEqual(["system"]);
    const hr = visibleModules(new PermissionSet([grant("module.hr"), grant("hr.read")]));
    expect(hr[0].nav.map((n) => n.label)).toEqual([
      "Overview", "Employees", "Leave", "Onboarding", "Resignations", "Organogram", "Queries", "Disciplinary", "Policies",
      "Commission", "Training", "Monthly reports", "Reports", "Staff verification", "Settings",
    ]);
    // Anonymous messages are for HR staff who answer them, not everyone who can read HR.
    const answerer = visibleModules(new PermissionSet([grant("module.hr"), grant("hr.read"), grant("hr.messages")]));
    expect(answerer[0].nav.map((n) => n.label)).toContain("Anonymous messages");
    // The Financial Controller opens HR for payroll and commission only.
    const controller = visibleModules(
      new PermissionSet([grant("module.hr"), grant("payroll.read"), grant("commission.approve"), grant("performance.read")]),
    );
    expect(controller[0].nav.map((n) => n.label)).toEqual(["Payroll", "Commission", "Performance", "Training", "Reports"]);
  });

  it("gives every module a unique department, path and permission", () => {
    for (const key of ["department", "basePath", "permission"] as const) {
      expect(new Set(modules.map((m) => m[key])).size).toBe(modules.length);
    }
  });
});
