"use client";

import { useActionState, useState } from "react";
import { Callout, RecordField, recordInputClass } from "@/components/record/kit";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { emailForOwnerContactChoice, type InviteableSeat, type OwnerInviteContact } from "@/lib/seats";
import { inviteAction, type InviteState } from "./actions";

export function InviteForm({
  seats,
  ownerContacts,
  canRecordContacts,
}: {
  seats: { role: InviteableSeat; label: string; hint: string }[];
  ownerContacts: OwnerInviteContact[];
  canRecordContacts: boolean;
}) {
  const [state, action, pending] = useActionState<InviteState, FormData>(inviteAction, null);
  const [seat, setSeat] = useState<InviteableSeat>(
    seats.find((s) => s.role === "MANAGER")?.role ?? seats[0]?.role ?? "MANAGER",
  );
  const [email, setEmail] = useState("");
  const ownerSeat = seat === "LANDLORD";
  const ownerBlocked = ownerSeat && !ownerContacts.some((c) => !c.taken);

  return (
    <div className="space-y-3">
      <form action={action}>
        <fieldset disabled={pending} className="flex min-w-0 flex-wrap items-end gap-3">
          <legend className="sr-only">Invitation details</legend>
          <RecordField label="Seat" required className="max-sm:w-full">
            <select
              id="invite-seat"
              name="role"
              required
              className={`${recordInputClass} max-sm:min-h-11`}
              value={seat}
              aria-describedby="invite-seat-hint"
              onChange={(e) => setSeat(e.target.value as InviteableSeat)}
            >
              {seats.map((s) => <option key={s.role} value={s.role}>{s.label}</option>)}
            </select>
          </RecordField>
          {ownerSeat && (
            <RecordField label="Owner contact" required className="max-w-full flex-1 basis-56">
              <select
                id="invite-owner-contact"
                name="subjectContactId"
                required
                className={`${recordInputClass} max-sm:min-h-11`}
                disabled={ownerBlocked}
                defaultValue=""
                onChange={(e) => setEmail(emailForOwnerContactChoice(ownerContacts, e.target.value))}
              >
                <option value="" disabled>
                  {ownerBlocked ? "No owner contact available" : "Select an owner…"}
                </option>
                {ownerContacts.map((c) => (
                  <option key={c.id} value={c.id} disabled={c.taken}>
                    {c.name}
                    {c.email ? ` · ${c.email}` : ""}
                    {c.taken ? " · seated or invited" : ""}
                  </option>
                ))}
              </select>
            </RecordField>
          )}
          <RecordField label="Email" required className="grow basis-56">
            <input
              id="invite-email"
              name="email"
              type="email"
              required
              autoComplete="email"
              placeholder="name@firm.example"
              className={`${recordInputClass} max-sm:min-h-11`}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </RecordField>
          <RecordSubmitButton pendingLabel="Sending…" disabled={ownerBlocked}>Send invite</RecordSubmitButton>
        </fieldset>
        <p id="invite-seat-hint" aria-live="polite" className="mt-3 text-[13px] text-ink-soft">
          {ownerSeat
            ? ownerBlocked
              ? canRecordContacts
                ? "Add an available owner in Contacts before inviting them."
                : "Ask staff to add an owner contact before inviting them."
              : "The owner will see properties linked to the selected contact."
            : seats.find((s) => s.role === seat)?.hint}
        </p>
      </form>
      {state?.ok && (
        <Callout tone="onfile" role="status">
          Invite created. Copy this one-time link now and share it privately with the invitee.
          <code className="mt-2 block select-all break-all text-xs text-ink">{state.url}</code>
        </Callout>
      )}
      {state && !state.ok && (
        <p className="text-sm text-gap" role="alert">{state.error}</p>
      )}
    </div>
  );
}
