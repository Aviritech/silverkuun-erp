import type { DepartmentModule } from "../types";

export const hrModule: DepartmentModule = {
  department: "hr",
  name: "HR/Admin",
  description: "Employee records, onboarding and exits, leave, conduct, payroll, performance, training and commission.",
  basePath: "/hr",
  permission: "module.hr",
  nav: [
    { section: "Workspace", label: "Overview", href: "/hr", permission: "hr.read" },
    { section: "Workspace", label: "Employees", href: "/hr/employees", permission: "hr.read" },
    { section: "Workspace", label: "Leave", href: "/hr/leave", permission: "hr.read" },
    { section: "Workspace", label: "Onboarding", href: "/hr/onboarding", permission: "hr.read" },
    { section: "Workspace", label: "Resignations", href: "/hr/offboarding", permission: "hr.read" },
    { section: "Workspace", label: "Organogram", href: "/hr/organogram", permission: "hr.read" },
    { section: "Conduct", label: "Queries", href: "/hr/queries", permission: "hr.read" },
    { section: "Conduct", label: "Disciplinary", href: "/hr/disciplinary", permission: "hr.read" },
    { section: "Conduct", label: "Policies", href: "/hr/policies", permission: "hr.read" },
    { section: "Conduct", label: "Anonymous messages", href: "/hr/messages", permission: "hr.messages" },
    { section: "Pay", label: "Payroll", href: "/hr/payroll", permission: "payroll.read" },
    { section: "Pay", label: "Commission", href: "/hr/commissions", permission: ["hr.read", "commission.manage", "commission.approve", "payroll.read"] },
    { section: "Growth", label: "Performance", href: "/hr/performance", permission: "performance.read" },
    { section: "Growth", label: "Training", href: "/hr/training" },
    { section: "Growth", label: "Monthly reports", href: "/hr/monthly-reports", permission: ["hr.read", "performance.review"] },
    { section: "Setup", label: "Reports", href: "/hr/reports", permission: ["hr.read", "payroll.read"] },
    { section: "Setup", label: "Staff verification", href: "/hr/verification", permission: "hr.read" },
    { section: "Setup", label: "Settings", href: "/hr/settings", permission: "hr.read" },
  ],
};
