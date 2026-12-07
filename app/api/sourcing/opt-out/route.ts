import { NextRequest, NextResponse } from "next/server";
import { SourcingRepository } from "@/lib/sourcing/repository";

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token") || "";
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(token)) return new NextResponse("Invalid opt-out link.", { status: 400 });
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Creator email preferences</title><body style="font:16px system-ui;max-width:34rem;margin:4rem auto;padding:0 1rem"><h1>Stop creator invitations</h1><p>Confirm to stop future InBFF creator invitation emails to this business contact.</p><form method="post"><input type="hidden" name="token" value="${token}"><button style="padding:.75rem 1.25rem;cursor:pointer">Stop invitations</button></form></body></html>`;
  return new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const contentType = request.headers.get("content-type") || "";
  const token = contentType.includes("application/json")
    ? String((await request.json().catch(() => ({})) as { token?: unknown }).token || "")
    : String((await request.formData().catch(() => new FormData())).get("token") || "");
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(token)) return new NextResponse("Invalid opt-out link.", { status: 400 });
  await new SourcingRepository().suppressContactByToken(token);
  return new NextResponse("You will not receive further InBFF creator invitations at this address.", { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}
