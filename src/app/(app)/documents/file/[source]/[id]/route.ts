import { NextResponse, type NextRequest } from "next/server";
import { logActivity } from "@/lib/activity/log";
import { getCurrentStaff } from "@/lib/auth/session";
import { DOCUMENT_SOURCES, isDocumentSource } from "@/modules/documents/constants";
import { documentFileUrl } from "@/modules/documents/queries";

/**
 * Opens (or, with ?download=1, saves) a document's file through a short-lived link. The row and the file are read as
 * the signed-in staff member, so row level security on the table and on Storage decides whether they may.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ source: string; id: string }> }) {
  await getCurrentStaff();
  const { source, id } = await params;
  if (!isDocumentSource(source) || !/^[0-9a-f-]{36}$/i.test(id)) return new NextResponse("Not found", { status: 404 });
  const download = request.nextUrl.searchParams.get("download") === "1";
  const url = await documentFileUrl(source, id, download);
  if (!url) return new NextResponse("Not found", { status: 404 });

  await logActivity("download", {
    path: "/documents",
    module: "documents",
    label: `${DOCUMENT_SOURCES[source].label} document`,
    detail: { source, id },
  });
  return NextResponse.redirect(url, { status: 303, headers: { "Cache-Control": "no-store" } });
}
