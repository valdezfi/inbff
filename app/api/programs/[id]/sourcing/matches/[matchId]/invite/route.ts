import { NextRequest, NextResponse } from "next/server";
import { nanoid } from "nanoid";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { SourcingRepository } from "@/lib/sourcing/repository";
import { creatorInngest } from "@/lib/sourcing/inngest";

export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string; matchId: string }> }) {
  const { id, matchId } = await params;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const program = await db.findProgramById(id);
  if (!program || program.userId !== session.userId) return NextResponse.json({ error: "Program not found." }, { status: 404 });
  if (program.status !== "active") return NextResponse.json({ error: "Publish this program before inviting creators." }, { status: 409 });
  if (!process.env.MAILGUN_API_KEY || !process.env.MAILGUN_DOMAIN || !process.env.MAILGUN_FROM || !process.env.NEXT_PUBLIC_APP_URL || !process.env.INNGEST_EVENT_KEY || !process.env.INNGEST_SIGNING_KEY) {
    return NextResponse.json({ error: "Creator invitations are not configured yet." }, { status: 503 });
  }
  if (process.env.NODE_ENV === "production" && !process.env.MYSQL_URL) {
    return NextResponse.json({ error: "Creator invitations need a persistent database." }, { status: 503 });
  }
  const repository = new SourcingRepository();
  const invite = await repository.reserveInvite({ id: nanoid(), matchId, programId: id, userId: session.userId });
  if (!invite) return NextResponse.json({ error: "A usable public business contact is unavailable for this creator." }, { status: 409 });
  if (invite.status === "sent") return NextResponse.json({ status: "sent" }, { status: 200 });
  if (invite.status === "sending") return NextResponse.json({ status: "sending" }, { status: 202 });
  try {
    await creatorInngest.send({ name: "inbff/creator-invite.requested", data: { inviteId: invite.id, programId: id } });
    return NextResponse.json({ status: "queued" }, { status: 202 });
  } catch {
    await repository.finishInvite(invite.id, "failed", "The invitation could not be queued");
    return NextResponse.json({ error: "The invitation could not be queued. Please retry." }, { status: 502 });
  }
}
