# WhatsApp readiness

The [Meta adapter](../src/server/notify/whatsapp.ts) sends plain text.
The [webhook](../src/app/api/v1/webhooks/whatsapp/route.ts) accepts delivery
updates and incoming messages. See the [integration tests](../tests/integration/whatsapp.test.ts).

Delivery is off by default. The [notification gateway](../src/server/notify/index.ts)
checks channel preference, sender configuration, a phone number and active
`MESSAGING` consent for the recipient in the workspace. If a WhatsApp
request fails those checks the gateway falls back to email. An unavailable
fallback address can fail delivery. Disabling WhatsApp alone does not stop
email delivery.

The catalogue below is a proposal. Verify sender approval, consent collection
and permitted message types before launch. Template-based delivery would
require implementation and testing in addition to provider approval.

## Configuration

See [the environment example](../.env.example). Webhook configuration is
independent of outbound delivery.

### Outbound

The adapter can send when all three variables are set and the gateway
checks pass, even with no webhook credentials.

| Var | Role |
| --- | --- |
| `WHATSAPP_PROVIDER` | `meta` enables the adapter |
| `WHATSAPP_PHONE_NUMBER_ID` | Graph API sender |
| `WHATSAPP_ACCESS_TOKEN` | Graph API bearer |

### Webhook

The route is 404 unless `WHATSAPP_PROVIDER=meta`. Outbound delivery is configured separately.

| Var | Role |
| --- | --- |
| `WHATSAPP_VERIFY_TOKEN` | webhook `GET` handshake |
| `WHATSAPP_APP_SECRET` | HMAC for `x-hub-signature-256`; fail-closed if unset while provider is `meta` |

A complete live channel (outbound **and** a verified webhook) needs all five.

## Launch checklist

| Item | Owner | Status |
| --- | --- | --- |
| Meta Business Manager account verified | ops | ☐ not started |
| WhatsApp Business Platform (Cloud API) app created | ops | ☐ not started |
| Display name + business profile approved | ops | ☐ not started |
| Dedicated sender number provisioned (UAE) | ops | ☐ not started |
| Template catalogue drafted EN | product | ☐ draft below |
| Template catalogue translated AR | product | ☐ not started |
| Templates submitted for Meta approval | ops | ☐ blocked on above |
| Opt-in capture flow agreed (append-only ConsentRecord, contacts + users) | product | ☐ not started |

## Draft template catalogue (EN — AR translation pending)

1. `notice_gate_reminder` — "Reminder: the notice window for {{property}} closes on {{date}}. Review before action."
2. `cheque_due_reminder` — "Cheque {{chequeNo}} for {{property}} is due {{date}}. Record-keeping reminder only."
3. `cheque_followup` — "Cheque {{chequeNo}} for {{property}} was due {{date}} and is not yet recorded as received."
4. `proof_request` — "{{workspace}} requests evidence: {{title}}. Upload securely (no account needed): {{link}}"
5. `proof_received_ack` — "Thank you — your upload for {{title}} was received and recorded."

Copy constraints apply (no "by law"/"enforceable"/"lawful" phrasing; always
"review before action", "based on supplied data").

## Architecture note

**Outbound (built):** sends route through `notify()` → `whatsappAdapter()`. With
`WHATSAPP_PROVIDER=meta` the adapter POSTs to the Meta Graph API, passing the
outbox `idempotencyKey` as `biz_opaque_callback_data` for callback correlation. The field alone does not guarantee deduplication.
Reconcile uncertain delivery before retrying.

**Webhook (built):** `GET` is the verify-token handshake; `POST` verifies a
raw-body HMAC (`x-hub-signature-256`) with `timingSafeEqual` before parsing, then
defers to the Outbox (`whatsapp.status`) and returns 200 fast — no business logic
runs inline (§7). It is inert (404) unless `WHATSAPP_PROVIDER=meta`, and fails
closed (500) if `WHATSAPP_APP_SECRET` is unset rather than trusting an
empty-string HMAC key.

**Inbound messages** go to the [event handler](../src/server/notify/whatsappEvents.ts).
It matches the sender’s normalized phone digits across contacts. A single
match can write the message text, sender and provider ID into permanent
workspace evidence as `TENANT_ACKNOWLEDGED`. Unknown or ambiguous senders
are skipped. Review this retention behavior before enabling callbacks.
An inbound message supplies neither a formal offer acceptance nor a proof
upload. WhatsApp proof submission remains unimplemented.
