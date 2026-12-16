import { MAX_FILES_PER_REQUEST, MAX_UPLOAD_BYTES, MAX_UPLOAD_TOTAL_BYTES } from "@/lib/uploadLimits";
import { prisma } from "../db";
import { validateLinkToken, consumeLinkUse } from "./secureLinks";
import { submitProofViaLink } from "./proofs";

// Proof submission via email (T7.4). The tokenized address proof+<token>@…
// routes the attachment through the same pipeline as the link upload page.

const TOKEN_ADDRESS = /^proof\+([A-Za-z0-9_-]{1,128})@([a-z0-9.-]+)$/i;

export async function processInboundProofEmail(message: {
  to: string;
  from: string;
  subject?: string;
  text?: string;
  attachments: { fileName: string; mime: string; data: Buffer }[];
}): Promise<{ accepted: boolean; reason?: string }> {
  const to = message.to.trim();
  const envelope = /^[^<>]*<([^<>]+)>$/.exec(to)?.[1] ?? to;
  const match = TOKEN_ADDRESS.exec(envelope);
  if (!match || match[2].toLowerCase() !== (process.env.EMAIL_INTAKE_DOMAIN ?? "intake.seneschal.example").toLowerCase()) return { accepted: false, reason: "no_token" };

  const validation = await validateLinkToken(match[1]);
  if (!validation.ok) return { accepted: false, reason: validation.reason };
  const { link } = validation;
  if (link.purpose !== "PROOF_UPLOAD" || link.scopeType !== "PROOF_REQUEST") return { accepted: false, reason: "wrong_purpose" };
  if (!message.attachments.length || message.attachments.length > MAX_FILES_PER_REQUEST
    || message.attachments.some((a) => !a.data.length || a.data.length > MAX_UPLOAD_BYTES)
    || message.attachments.reduce((total, a) => total + a.data.length, 0) > MAX_UPLOAD_TOTAL_BYTES) {
    return { accepted: false, reason: "invalid_attachments" };
  }
  // scope-audit: validated proof link binds the exact workspace and request.
  const request = await prisma.proofRequest.findFirst({
    where: { id: link.scopeId, workspaceId: link.workspaceId, status: { in: ["OPEN", "SENT", "WAITING_PROOF", "OVERDUE"] } },
    select: { id: true },
  });
  if (!request) return { accepted: false, reason: "proof_closed" };

  // H4: consume-first; a lost race (e.g. duplicate inbound delivery of the same
  // mail) short-circuits before re-ingesting the attachments.
  const { consumed } = await consumeLinkUse(validation.link.id);
  if (!consumed) return { accepted: false, reason: "exhausted" };

  await submitProofViaLink(
    validation.link,
    message.attachments,
    message.text?.slice(0, 2000) || message.subject?.slice(0, 255),
    { source: "EMAIL_INTAKE" },
  );

  // inbound message recorded for the notification log
  await prisma.notificationMessage.create({
    data: {
      workspaceId: validation.link.workspaceId,
      channel: "EMAIL",
      direction: "INBOUND",
      toContactId: validation.link.contactId,
      templateCode: "proof_email_intake_v1",
      subject: message.subject ?? null,
      status: "RECEIVED",
      relatedType: "PROOF_REQUEST",
      relatedId: validation.link.scopeId,
    },
  });
  return { accepted: true };
}

/** Tokenized intake address for a secure link token (shown in outbound mail). */
export function intakeAddress(token: string): string {
  const domain = process.env.EMAIL_INTAKE_DOMAIN ?? "intake.seneschal.example";
  return `proof+${token}@${domain}`;
}
