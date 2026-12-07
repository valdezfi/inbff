import { sendEmail } from "@/lib/email";
import { SourcingRepository } from "./repository";

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] || character);
}

export async function sendProgramInvite(inviteId: string, repository = new SourcingRepository()): Promise<"sent" | "failed" | "skipped"> {
  const reserved = await repository.claimInvite(inviteId);
  if (!reserved) return "skipped";
  try {
    // lib/email.ts intentionally logs in development when Mailgun is absent.
    // A real creator invitation must never be recorded as sent in that mode.
    if (!process.env.MAILGUN_API_KEY || !process.env.MAILGUN_DOMAIN || !process.env.MAILGUN_FROM) throw new Error("Mailgun is not configured");
    const context = await repository.getPrivateContactForInvite(inviteId);
    if (!context) throw new Error("Program or public business contact is unavailable");
    const appUrl = process.env.NEXT_PUBLIC_APP_URL;
    if (!appUrl) throw new Error("NEXT_PUBLIC_APP_URL is not configured");
    const base = new URL(appUrl);
    if (process.env.NODE_ENV === "production" && base.protocol !== "https:") throw new Error("An HTTPS app URL is required");
    const joinUrl = new URL(`/join/${encodeURIComponent(context.programId)}`, base).toString();
    const optOutUrl = new URL(`/api/sourcing/opt-out?token=${encodeURIComponent(context.optOutToken)}`, base).toString();
    const name = context.brandName || context.shopDomain || "the brand";
    const subject = `${name.replace(/[\r\n]/g, " ")} invites you to its InBFF affiliate program`;
    const text = `Hello,\n\n${name} would like to invite you to its ${context.programName} affiliate program on InBFF. The program offers ${context.commissionRate}% commission on eligible referred orders. You can review the program and choose whether to join here: ${joinUrl}\n\nIf you do not want further creator invitations from InBFF, opt out here: ${optOutUrl}\n\nInBFF`;
    const html = `<p>Hello,</p><p>${escapeHtml(name)} would like to invite you to its <strong>${escapeHtml(context.programName)}</strong> affiliate program on InBFF.</p><p>The program offers ${Number(context.commissionRate)}% commission on eligible referred orders. Review the program and decide whether to join:</p><p><a href="${escapeHtml(joinUrl)}">View affiliate program</a></p><p style="font-size:12px;color:#64748b">If you do not want further creator invitations from InBFF, <a href="${escapeHtml(optOutUrl)}">opt out here</a>.</p>`;
    await sendEmail({ to: context.email, subject, text, html });
    await repository.finishInvite(inviteId, "sent");
    return "sent";
  } catch (error) {
    await repository.finishInvite(inviteId, "failed", error instanceof Error ? error.message : "Invitation failed");
    return "failed";
  }
}
