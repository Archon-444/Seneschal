import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWorkspace, prisma, resetDb } from "../helpers";
import { deliverNotification, notify } from "@/server/notify";
import { deliveryOverview } from "@/server/services/notifications";
import { deliveryLabel, deliveryStatus } from "@/server/notify/delivery";
import { dispatchPending } from "@/server/outbox";

const handlers = { "notification.send": deliverNotification };
const send = vi.fn<typeof fetch>();

beforeEach(async () => {
  await resetDb();
  vi.stubEnv("EMAIL_PROVIDER", "resend");
  vi.stubGlobal("fetch", send.mockReset());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function queue() {
  const workspace = await makeWorkspace("Delivery");
  const message = await notify({
    workspaceId: workspace.workspaceId, channel: "EMAIL", templateCode: "renewal_offer_v1",
    toAddress: "tenant@example.test", body: "private link",
  });
  const key = `notification.send:${message.id}`;
  const job = () => prisma.outbox.findFirstOrThrow({ where: { idempotencyKey: key } });
  const status = () => prisma.notificationMessage.findUniqueOrThrow({ where: { id: message.id } });
  async function retry() {
    await prisma.outbox.updateMany({ where: { idempotencyKey: key }, data: { availableAt: new Date(0) } });
    return dispatchPending(handlers);
  }
  return { workspace, message, key, job, status, retry };
}

describe("external notification delivery", () => {
  it("retries a 503 with the same provider key and records acceptance once", async () => {
    const { key, job, status, retry } = await queue();
    send.mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ id: "accepted-id" }));
    await dispatchPending(handlers);
    expect(await job()).toMatchObject({ status: "pending", attempts: 1, payload: { body: "private link" } });
    expect((await status()).status).toBe("QUEUED");
    expect(await retry()).toBe(1);
    expect(send.mock.calls.map(([, init]) => new Headers(init?.headers).get("Idempotency-Key"))).toEqual([key, key]);
    expect(await status()).toMatchObject({ status: "SENT", providerRef: "accepted-id" });
    expect(deliveryLabel[deliveryStatus(await status())]).toBe("Provider accepted");
    expect(await job()).toMatchObject({ status: "dispatched", attempts: 2 });
    expect((await job()).payload).not.toHaveProperty("body");
    expect(await retry()).toBe(0);
  });

  it("stops on permanent rejection, scrubs the secret and never logs provider content", async () => {
    const { job, status, retry } = await queue();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    send.mockResolvedValueOnce(new Response("private link", { status: 422 }));
    await dispatchPending(handlers);
    expect(await job()).toMatchObject({ status: "failed", attempts: 1 });
    expect((await status()).status).toBe("FAILED");
    expect((await job()).payload).not.toHaveProperty("body");
    expect(await retry()).toBe(0);
    expect(log.mock.calls.flat().map(String).join(" ")).not.toContain("private link");
  });

  it("shows missed sends to the workspace administrator without exposing recipients or secrets", async () => {
    const admin = await makeWorkspace("Admin", { role: "WORKSPACE_ADMIN" });
    const other = await makeWorkspace("Other", { role: "WORKSPACE_ADMIN" });
    await notify({ workspaceId: admin.workspaceId, channel: "INAPP", body: "private", templateCode: "risk_flag_v1" });
    const message = await notify({
      workspaceId: admin.workspaceId, channel: "EMAIL", templateCode: "renewal_offer_v1",
      subject: "Private unit", body: "private link",
    });
    expect((await deliveryOverview(admin.ctx)).queued).toBe(1);
    await dispatchPending(handlers);
    expect(send).not.toHaveBeenCalled();
    const overview = await deliveryOverview(admin.ctx);
    expect(overview).toMatchObject({ queued: 0, failureCount: 1, failures: [{ id: message.id }] });
    expect(Object.keys(overview.failures[0]).sort()).toEqual(["channel", "createdAt", "id", "templateCode"]);
    expect((await deliveryOverview(other.ctx)).failures).toEqual([]);
    await expect(deliveryOverview({ ...admin.ctx, role: "CLIENT_VIEWER" })).rejects.toMatchObject({ status: 403 });
    expect((await prisma.outbox.findFirstOrThrow()).status).toBe("failed");
  });

  it("does not turn an old failed notification into a successful dispatch", async () => {
    const { message, job } = await queue();
    await prisma.notificationMessage.update({ where: { id: message.id }, data: { status: "FAILED" } });
    await dispatchPending(handlers);
    expect((await job()).status).toBe("failed");
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps a temporary failure pending until the fifth attempt", async () => {
    const { job, status, retry } = await queue();
    send.mockImplementation(async () => new Response(null, { status: 429 }));
    for (let i = 1; i <= 5; i++) {
      await retry();
      expect(await job()).toMatchObject({ status: i < 5 ? "pending" : "failed", attempts: i });
      expect((await status()).status).toBe(i < 5 ? "QUEUED" : "FAILED");
    }
    expect((await job()).payload).not.toHaveProperty("body");
    expect(send).toHaveBeenCalledTimes(5);
  });
});
