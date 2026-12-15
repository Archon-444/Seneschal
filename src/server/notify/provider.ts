import { PermanentOutboxError } from "../outbox";

/** Never include provider response bodies in logs. A rejection may echo a secure link. */
export function checkProviderResponse(provider: string, response: Response) {
  if (response.ok) return;
  const { status } = response;
  const reason = `${provider} returned HTTP ${status}`;
  if (status >= 400 && status < 500 && ![408, 409, 425, 429].includes(status)) {
    throw new PermanentOutboxError(reason);
  }
  throw new Error(reason);
}
