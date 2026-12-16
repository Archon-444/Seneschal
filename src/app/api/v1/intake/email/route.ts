import { createHmac, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { processInboundProofEmail } from "@/server/services/emailIntake";
import { MAX_FILES_PER_REQUEST, MAX_UPLOAD_BYTES, MAX_UPLOAD_TOTAL_BYTES } from "@/lib/uploadLimits";

const ENCODED_TOTAL_CAP = Math.ceil(MAX_UPLOAD_TOTAL_BYTES / 3) * 4 + MAX_FILES_PER_REQUEST * 4;
const MAX_BODY_BYTES = ENCODED_TOTAL_CAP + 32 * 1024;
const MAX_AGE_SECONDS = 300;
const bodySchema = z.object({
  to: z.string().min(1).max(320),
  from: z.string().min(1).max(320),
  subject: z.string().max(255).optional(),
  text: z.string().max(2000).optional(),
  attachments: z.array(z.object({
    filename: z.string().min(1).max(255).regex(/^[^\x00-\x1f\x7f/\\]+$/),
    contentType: z.string().max(100).regex(/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i).optional(),
    content: z.string().min(4).max(Math.ceil(MAX_UPLOAD_BYTES / 3) * 4)
      .refine((value) => value.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(value)),
  })).min(1).max(MAX_FILES_PER_REQUEST),
});

async function readBoundedBody(req: NextRequest) {
  if (!req.body || Number(req.headers.get("content-length")) > MAX_BODY_BYTES) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, total);
  } finally {
    reader.releaseLock();
  }
}

// A trusted mail relay normalizes the provider payload and signs the exact raw
// request bytes. There is no anonymous/provider-agnostic fallback.
export async function POST(req: NextRequest) {
  const secret = process.env.EMAIL_INTAKE_SECRET;
  if (process.env.EMAIL_INTAKE_ENABLED !== "true" || !process.env.EMAIL_INTAKE_DOMAIN || !secret || secret.length < 32) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const timestamp = req.headers.get("x-seneschal-timestamp") ?? "";
  const signature = req.headers.get("x-seneschal-signature") ?? "";
  if (!/^\d{10}$/.test(timestamp) || !/^[a-f0-9]{64}$/i.test(signature)
    || Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > MAX_AGE_SECONDS) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const raw = await readBoundedBody(req);
  if (!raw) return NextResponse.json({ error: "Invalid body size" }, { status: 413 });
  const expected = createHmac("sha256", secret).update(timestamp + ".").update(raw).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw.toString("utf8"));
  } catch {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  if (parsed.data.attachments.reduce((total, a) => total + a.content.length, 0) > ENCODED_TOTAL_CAP) {
    return NextResponse.json({ error: "Invalid body size" }, { status: 413 });
  }
  const result = await processInboundProofEmail({
    ...parsed.data,
    attachments: parsed.data.attachments.map((a) => ({
      fileName: a.filename,
      mime: a.contentType ?? "application/octet-stream",
      data: Buffer.from(a.content, "base64"),
    })),
  });
  return NextResponse.json({ accepted: result.accepted });
}
