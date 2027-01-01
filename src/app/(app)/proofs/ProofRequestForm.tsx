"use client";

import { useMemo, useState } from "react";
import type { ProofRequestScopeOption } from "@/server/services/proofs";
import { RecordField, Sheet, SheetHeading, SheetNote, recordInputClass } from "@/components/record/kit";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { createProofRequestAction } from "../actions";

export function ProofRequestForm({ options }: { options: ProofRequestScopeOption[] }) {
  const [scope, setScope] = useState(options[0]?.value ?? "");
  const selected = useMemo(() => options.find((option) => option.value === scope), [options, scope]);

  return (
    <Sheet>
      <SheetHeading>New proof request</SheetHeading>
      {options.length === 0 ? (
        <SheetNote>No assigned client or property has a linked contact. Ask your workspace administrator to add one.</SheetNote>
      ) : (
        <form action={createProofRequestAction} className="space-y-4 max-sm:[&_input]:h-11 max-sm:[&_select]:h-11">
          <SheetNote>The contact receives a secure upload link by email. They don’t need an account.</SheetNote>
          <RecordField label="Related to" required>
            <select
              name="scope"
              required
              className={recordInputClass}
              value={scope}
              onChange={(event) => setScope(event.target.value)}
            >
              {options.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </RecordField>
          <RecordField label="Assign to contact" required>
            <select name="assignedContactId" required className={recordInputClass} defaultValue="" key={scope}>
              <option value="" disabled>Select a contact</option>
              {selected?.assignees.map((contact) => (
                <option key={contact.id} value={contact.id}>
                  {contact.label} ({contact.kind})
                </option>
              ))}
            </select>
          </RecordField>
          <RecordField label="Title" required>
            <input name="title" required className={recordInputClass} placeholder="Receipt for cheque 4" />
          </RecordField>
          <RecordField label="Required evidence" required>
            <textarea
              name="requiredEvidence"
              required
              rows={3}
              className={`${recordInputClass} !h-auto py-2`}
              placeholder="Photo of deposit slip or bank confirmation"
            />
          </RecordField>
          <RecordField label="Due date">
            <input name="dueAt" type="date" className={recordInputClass} />
          </RecordField>
          <RecordSubmitButton pendingLabel="Creating…">Create &amp; send secure link</RecordSubmitButton>
        </form>
      )}
    </Sheet>
  );
}
