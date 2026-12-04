/** Where each kind of document comes from, the bucket its file is in, and the record page it belongs to. */
export const DOCUMENT_SOURCES = {
  library: { label: "Library", bucket: "documents", table: "documents", recordPath: null },
  member: { label: "Member files", bucket: "member-documents", table: "member_documents", recordPath: "/administration/members/" },
  loan: { label: "Loan files", bucket: "loan-documents", table: "loan_documents", recordPath: "/credit/loans/" },
  employee: { label: "Employee files", bucket: "hr-documents", table: "employee_documents", recordPath: "/hr/employees/" },
  payment: { label: "Payment evidence", bucket: "finance-evidence", table: "finance_attachments", recordPath: "/accounts/transactions/" },
} as const;

export type DocumentSource = keyof typeof DOCUMENT_SOURCES;

export function isDocumentSource(value: unknown): value is DocumentSource {
  return typeof value === "string" && Object.hasOwn(DOCUMENT_SOURCES, value);
}

export const DOCUMENT_CATEGORIES = {
  general: "General",
  policy: "Policy or procedure",
  circular: "Circular or memo",
  contract: "Contract or agreement",
  report: "Report",
  template: "Form or template",
  minutes: "Minutes",
  correspondence: "Letter or correspondence",
  other: "Other",
} as const;

export type DocumentCategory = keyof typeof DOCUMENT_CATEGORIES;

export const LIBRARY_FILE_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "text/plain",
  "text/csv",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
] as const;

/** For the file picker. Browsers sometimes leave the type blank for CSV and Office files, so extensions are listed too. */
export const LIBRARY_ACCEPT = [...LIBRARY_FILE_TYPES, ".pdf", ".jpg", ".jpeg", ".png", ".txt", ".csv", ".doc", ".docx", ".xls", ".xlsx"].join(",");

const TYPE_BY_EXTENSION: Record<string, (typeof LIBRARY_FILE_TYPES)[number]> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  txt: "text/plain",
  csv: "text/csv",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/** The file's type, from what the browser said or, when that is blank or generic, from its extension. */
export function libraryFileType(name: string, declared: string): (typeof LIBRARY_FILE_TYPES)[number] | null {
  if ((LIBRARY_FILE_TYPES as readonly string[]).includes(declared)) return declared as (typeof LIBRARY_FILE_TYPES)[number];
  const ext = name.toLowerCase().split(".").pop() ?? "";
  return TYPE_BY_EXTENSION[ext] ?? null;
}

export const MAX_LIBRARY_BYTES = 10 * 1024 * 1024;

/** Who a library document is shared with. "permission" audiences are a department, through its module permission. */
export type Audience = "private" | "everyone" | "permission";

export const DEPARTMENT_AUDIENCES = [
  { permission: "module.administration", label: "Operations (Administration)" },
  { permission: "module.accounts", label: "Accounts" },
  { permission: "module.credit", label: "Credit" },
  { permission: "module.hr", label: "HR" },
  { permission: "module.internal_audit", label: "Internal Audit" },
  { permission: "module.system", label: "System administrators" },
] as const;

export function audienceLabel(audience: string | null, permission: string | null, branchName?: string | null): string {
  const where = branchName ? ` at ${branchName}` : "";
  if (audience === "private") return "Only the uploader";
  if (audience === "everyone") return branchName ? `Everyone at ${branchName}` : "All staff";
  const dept = DEPARTMENT_AUDIENCES.find((a) => a.permission === permission);
  return dept ? `Everyone in ${dept.label}${where}` : `Holders of ${permission}${where}`;
}

export function fileKind(mime: string): string {
  if (mime === "application/pdf") return "PDF";
  if (mime.startsWith("image/")) return "Image";
  if (mime.includes("word")) return "Word";
  if (mime.includes("excel") || mime.includes("spreadsheet")) return "Excel";
  if (mime === "text/csv") return "CSV";
  return "Text";
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** "Kyc Form" -> "KYC Form": document type names made from database codes, with their acronyms restored. */
export function prettyTypeName(name: string): string {
  return name.replace(/\b(Kyc|Nin|Id|Gsi|Cv)\b/g, (w) => w.toUpperCase());
}
