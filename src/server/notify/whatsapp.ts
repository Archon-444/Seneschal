import { checkProviderResponse } from "./provider";
import type { ProviderAdapter } from "./index";

// WhatsApp provider adapter. Mirrors email.ts's console/resend split:
// WHATSAPP_PROVIDER=meta sends via the Meta Cloud API; anything else is a safe
// no-op console log (default — nothing leaves the system without credentials).

/** True only when the Meta provider is fully configured. */
export function whatsappConfigured(): boolean {
  return (
    process.env.WHATSAPP_PROVIDER === "meta" &&
    !!process.env.WHATSAPP_PHONE_NUMBER_ID &&
    !!process.env.WHATSAPP_ACCESS_TOKEN
  );
}

export function whatsappAdapter(): ProviderAdapter {
  return process.env.WHATSAPP_PROVIDER === "meta" ? metaAdapter() : consoleAdapter();
}

function consoleAdapter(): ProviderAdapter {
  return {
    async send({ to }) {
      console.log(`[whatsapp:console] to=${to} (provider not configured — no-op)`);
      return { providerRef: null };
    },
  };
}

function metaAdapter(): ProviderAdapter {
  return {
    async send({ to, body, idempotencyKey }) {
      const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
      // H1: Meta's Cloud API dedupes on `biz_opaque_callback_data` per phone
      // number within a 24h window. Same key as our outbox idempotencyKey so a
      // crashed-after-accept retry isn't a second send.
      const payload: Record<string, unknown> = {
        messaging_product: "whatsapp",
        to,
        type: "text",
        text: { body },
      };
      if (idempotencyKey) payload.biz_opaque_callback_data = idempotencyKey;
      const res = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
        method: "POST",
        signal: AbortSignal.timeout(15_000),
        headers: {
          Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });
      checkProviderResponse("WhatsApp", res);
      const data = (await res.json()) as { messages?: { id?: string }[] };
      return { providerRef: data.messages?.[0]?.id ?? null };
    },
  };
}
