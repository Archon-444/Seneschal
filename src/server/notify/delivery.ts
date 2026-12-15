import type { MessageStatus } from "@prisma/client";

export type DeliveryStatus = MessageStatus | "SIMULATED";

/** SENT is a provider acknowledgement. Delivery requires a separate receipt. */
export const deliveryLabel: Record<DeliveryStatus, string> = {
  QUEUED: "Queued",
  SENT: "Provider accepted",
  DELIVERED: "Delivered",
  READ: "Read",
  FAILED: "Failed",
  RECEIVED: "Received",
  SIMULATED: "Simulated",
};

export function deliveryStatus(message: { status: MessageStatus; providerRef: string | null }): DeliveryStatus {
  if (message.status === "SENT" && message.providerRef?.startsWith("console-")) return "SIMULATED";
  return message.status;
}
