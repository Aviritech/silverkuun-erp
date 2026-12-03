import "server-only";
import { formatDate, formatDateTime } from "@/lib/format";
import { notifyLater, type Message, type ServiceDb } from "@/lib/mail/notify";

/**
 * The HR emails, following the old HR system's triggers. Each one is sent after the response, once the change it
 * describes has passed the database's checks, and says only that something needs looking at and where. The details
 * (letters, query text, outcomes, amounts) stay in the ERP.
 */

type EmployeeRow = { id: string; first_name: string; last_name: string; branch_id: string | null; staff_id: string | null };

async function employee(db: ServiceDb, id: string): Promise<EmployeeRow | null> {
  const { data, error } = await db.from("employees").select("id, first_name, last_name, branch_id, staff_id").eq("id", id).maybeSingle();
  if (error) throw error;
  return data as EmployeeRow | null;
}

const fullName = (e: EmployeeRow) => `${e.first_name} ${e.last_name}`;

/** HR for the employee's branch. */
const hrFor = (e: EmployeeRow, except?: string | null) => ({ permission: "hr.manage", branchId: e.branch_id, except: [except] });

async function one<T>(db: ServiceDb, table: string, columns: string, id: string): Promise<T | null> {
  const { data, error } = await db.from(table).select(columns).eq("id", id).maybeSingle();
  if (error) throw error;
  return data as T | null;
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

type QueryRow = { id: string; employee_id: string; issued_by: string; response_due_on: string | null };

async function supervisorsOf(db: ServiceDb, queryId: string): Promise<string[]> {
  const { data, error } = await db.from("staff_query_supervisors").select("employee_id").eq("query_id", queryId);
  if (error) throw error;
  return data.map((s) => s.employee_id as string);
}

export function queryIssued(queryId: string) {
  return notifyLater(async (db) => {
    const q = await one<QueryRow>(db, "staff_queries", "id, employee_id, issued_by, response_due_on", queryId);
    if (!q) return [];
    const e = await employee(db, q.employee_id);
    if (!e) return [];
    const messages: Message[] = [
      {
        to: { employeeIds: [e.id] },
        notice: {
          subject: "You have been issued a query",
          lines: [
            "HR has issued you a query. Please read it and send your response in the ERP" +
              (q.response_due_on ? ` by ${formatDate(q.response_due_on)}.` : "."),
          ],
          link: { path: "/me/queries", label: "Open my queries" },
        },
      },
    ];
    const supervisors = await supervisorsOf(db, q.id);
    if (supervisors.length) messages.push(supervisorMessage(supervisors, e));
    return messages;
  });
}

function supervisorMessage(supervisorIds: string[], e: EmployeeRow): Message {
  return {
    to: { employeeIds: supervisorIds },
    notice: {
      subject: `You're a supervisor on a query to ${fullName(e)}`,
      lines: [`HR has named you as a supervisor on a query issued to ${fullName(e)}. You can follow it from My HR.`],
      link: { path: "/me/queries", label: "Open queries" },
    },
  };
}

export function querySupervisorsChanged(queryId: string, before: string[]) {
  return notifyLater(async (db) => {
    const q = await one<QueryRow>(db, "staff_queries", "id, employee_id, issued_by, response_due_on", queryId);
    if (!q) return [];
    const e = await employee(db, q.employee_id);
    const added = (await supervisorsOf(db, q.id)).filter((id) => !before.includes(id));
    return e && added.length ? [supervisorMessage(added, e)] : [];
  });
}

export function queryResponded(queryId: string) {
  return notifyLater(async (db) => {
    const q = await one<QueryRow>(db, "staff_queries", "id, employee_id, issued_by, response_due_on", queryId);
    if (!q) return [];
    const e = await employee(db, q.employee_id);
    if (!e) return [];
    return [
      {
        to: { staffIds: [q.issued_by] },
        notice: {
          subject: `${fullName(e)} has responded to a query`,
          lines: [`${fullName(e)} has sent a response to the query you issued. It is ready for you to review and close.`],
          link: { path: `/hr/queries/${q.id}`, label: "Open the query" },
        },
      },
    ];
  });
}

export function queryClosed(queryId: string) {
  return notifyLater(async (db) => {
    const q = await one<QueryRow>(db, "staff_queries", "id, employee_id, issued_by, response_due_on", queryId);
    if (!q) return [];
    return [
      {
        to: { employeeIds: [q.employee_id] },
        notice: {
          subject: "Your query has been closed",
          lines: ["HR has closed a query issued to you and recorded the outcome. You can read it in the ERP."],
          link: { path: "/me/queries", label: "Open my queries" },
        },
      },
    ];
  });
}

// ---------------------------------------------------------------------------
// Disciplinary hearings
// ---------------------------------------------------------------------------

type CaseRow = { id: string; employee_id: string; hearing_at: string | null; venue: string | null; created_by: string };

/** The employee, the committee and the witnesses, when a hearing is set or moved. */
export function hearingScheduled(caseId: string, rescheduled: boolean) {
  return notifyLater(async (db) => {
    const c = await one<CaseRow>(db, "disciplinary_cases", "id, employee_id, hearing_at, venue, created_by", caseId);
    if (!c?.hearing_at) return [];
    const { data, error } = await db.from("disciplinary_participants").select("employee_id").eq("case_id", c.id);
    if (error) throw error;
    const when = `${formatDateTime(c.hearing_at)}${c.venue ? `, ${c.venue}` : ""}`;
    return [
      {
        to: { employeeIds: data.map((p) => p.employee_id as string) },
        notice: {
          subject: rescheduled ? "A disciplinary hearing has been moved" : "You're invited to a disciplinary hearing",
          lines: [
            rescheduled ? `A disciplinary hearing you're invited to has been moved to ${when}.` : `You're invited to a disciplinary hearing on ${when}.`,
            "Please accept or decline the invitation in the ERP.",
          ],
          link: { path: "/me/hearings", label: "Open my hearings" },
        },
      },
    ];
  });
}

export function hearingAnswered(caseId: string, employeeId: string, accepted: boolean) {
  return notifyLater(async (db) => {
    const c = await one<CaseRow>(db, "disciplinary_cases", "id, employee_id, hearing_at, venue, created_by", caseId);
    const e = await employee(db, employeeId);
    if (!c || !e) return [];
    return [
      {
        to: { staffIds: [c.created_by] },
        notice: {
          subject: `${fullName(e)} has ${accepted ? "accepted" : "declined"} a hearing invitation`,
          lines: [`${fullName(e)} has ${accepted ? "accepted" : "declined"} the invitation to a disciplinary hearing you set up.`],
          link: { path: `/hr/disciplinary/${c.id}`, label: "Open the case" },
        },
      },
    ];
  });
}

export function caseConcluded(caseId: string) {
  return notifyLater(async (db) => {
    const c = await one<CaseRow>(db, "disciplinary_cases", "id, employee_id, hearing_at, venue, created_by", caseId);
    if (!c) return [];
    return [
      {
        to: { employeeIds: [c.employee_id] },
        notice: {
          subject: "Your disciplinary case has been concluded",
          lines: ["A disciplinary case concerning you has been concluded. You can read the outcome in the ERP."],
          link: { path: "/me/hearings", label: "Open my hearings" },
        },
      },
    ];
  });
}

// ---------------------------------------------------------------------------
// Onboarding
// ---------------------------------------------------------------------------

type OnboardingRow = { id: string; employee_id: string; start_date: string; created_by: string; status: string };

export function onboardingStarted(caseId: string) {
  return notifyLater(async (db) => {
    const c = await one<OnboardingRow>(db, "onboarding_cases", "id, employee_id, start_date, created_by, status", caseId);
    if (!c) return [];
    return [
      {
        to: { employeeIds: [c.employee_id] },
        notice: {
          subject: "Your offer from Silverkuun",
          lines: [
            `Welcome. Your offer letter is ready, with a start date of ${formatDate(c.start_date)}.`,
            "Please read it, accept or decline it, and upload the documents HR has asked for, in the ERP.",
          ],
          link: { path: "/me/onboarding", label: "Open my onboarding" },
        },
      },
    ];
  });
}

export function offerAnswered(caseId: string, accepted: boolean) {
  return notifyLater(async (db) => {
    const c = await one<OnboardingRow>(db, "onboarding_cases", "id, employee_id, start_date, created_by, status", caseId);
    const e = c && (await employee(db, c.employee_id));
    if (!c || !e) return [];
    const notice = {
      subject: `${fullName(e)} has ${accepted ? "accepted" : "declined"} their offer`,
      lines: [`${fullName(e)} has ${accepted ? "accepted" : "declined"} their offer of employment.`],
      link: { path: `/hr/onboarding/${c.id}`, label: "Open onboarding" },
    };
    return [{ to: hrFor(e), notice }, { to: { staffIds: [c.created_by] }, notice }];
  });
}

export function onboardingFinished(caseId: string, completed: boolean) {
  return notifyLater(async (db) => {
    const c = await one<OnboardingRow>(db, "onboarding_cases", "id, employee_id, start_date, created_by, status", caseId);
    if (!c || !completed) return [];
    return [
      {
        to: { employeeIds: [c.employee_id] },
        notice: {
          subject: "Your onboarding is complete",
          lines: ["HR has completed your onboarding. Welcome to Silverkuun."],
          link: { path: "/me", label: "Open My HR" },
        },
      },
    ];
  });
}

// ---------------------------------------------------------------------------
// Resignations
// ---------------------------------------------------------------------------

type ResignationRow = { id: string; employee_id: string; interview_at: string | null; interview_venue: string | null };

async function resignation(db: ServiceDb, caseId: string) {
  const c = await one<ResignationRow>(db, "resignation_cases", "id, employee_id, interview_at, interview_venue", caseId);
  const e = c && (await employee(db, c.employee_id));
  return c && e ? { c, e } : null;
}

const toEmployee = (e: EmployeeRow, subject: string, line: string): Message => ({
  to: { employeeIds: [e.id] },
  notice: { subject, lines: [line], link: { path: "/me/resignation", label: "Open my resignation" } },
});

const toHr = (c: ResignationRow, e: EmployeeRow, subject: string, line: string): Message => ({
  to: hrFor(e, e.staff_id),
  notice: { subject, lines: [line], link: { path: `/hr/offboarding/${c.id}`, label: "Open the resignation" } },
});

/** The latest resignation of the signed-in employee, which has just been submitted. */
export function resignationSubmitted(employeeId: string) {
  return notifyLater(async (db) => {
    const { data, error } = await db
      .from("resignation_cases")
      .select("id")
      .eq("employee_id", employeeId)
      .order("submitted_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    const r = data && (await resignation(db, data.id as string));
    if (!r) return [];
    return [toHr(r.c, r.e, `${fullName(r.e)} has resigned`, `${fullName(r.e)} has submitted a resignation letter.`)];
  });
}

export function resignationEvent(caseId: string, event: "interview" | "questionnaire" | "questionnaireDone" | "clearance" | "cleared" | "withdrawn") {
  return notifyLater(async (db) => {
    const r = await resignation(db, caseId);
    if (!r) return [];
    const { c, e } = r;
    switch (event) {
      case "interview":
        return [
          toEmployee(
            e,
            "Your exit interview",
            `HR has scheduled your exit interview for ${c.interview_at ? formatDateTime(c.interview_at) : "a date in the ERP"}` +
              `${c.interview_venue ? `, ${c.interview_venue}` : ""}. Please confirm it in the ERP.`,
          ),
        ];
      case "questionnaire":
        return [toEmployee(e, "Your exit questionnaire", "HR has sent you an exit questionnaire. Please fill it in in the ERP.")];
      case "questionnaireDone":
        return [toHr(c, e, `${fullName(e)} has sent their exit questionnaire`, `${fullName(e)} has filled in their exit questionnaire.`)];
      case "withdrawn":
        return [toHr(c, e, `${fullName(e)} has withdrawn their resignation`, `${fullName(e)} has withdrawn their resignation.`)];
      case "cleared":
        return [toHr(c, e, `${fullName(e)} has been cleared`, `${fullName(e)} has been cleared. The resignation is ready to close.`)];
      case "clearance": {
        const { data, error } = await db.from("resignation_clearance_officers").select("employee_id").eq("case_id", c.id);
        if (error) throw error;
        return [
          {
            to: { employeeIds: data.map((o) => o.employee_id as string) },
            notice: {
              subject: `Clearance needed for ${fullName(e)}`,
              lines: [`${fullName(e)} is leaving. HR has asked you to check for anything outstanding and clear them in the ERP.`],
              link: { path: "/me/clearances", label: "Open clearances" },
            },
          },
        ];
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Leave
// ---------------------------------------------------------------------------

/** Tells the employee once a request has been decided either way. Steps along the way send nothing. */
export function leaveDecided(requestId: string) {
  return notifyLater(async (db) => {
    const { data, error } = await db.from("leave_requests").select("employee_id, status, start_date, end_date").eq("id", requestId).maybeSingle();
    if (error) throw error;
    if (!data || (data.status !== "approved" && data.status !== "rejected")) return [];
    const approved = data.status === "approved";
    return [
      {
        to: { employeeIds: [data.employee_id as string] },
        notice: {
          subject: approved ? "Your leave has been approved" : "Your leave request was not approved",
          lines: [
            `Your leave request for ${formatDate(data.start_date as string)} to ${formatDate(data.end_date as string)} has ${approved ? "been approved" : "not been approved"}.`,
          ],
          link: { path: "/me/leave", label: "Open my leave" },
        },
      },
    ];
  });
}
