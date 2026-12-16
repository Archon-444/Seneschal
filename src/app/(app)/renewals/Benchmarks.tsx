import type { listBenchmarks } from "@/server/services/renewals";
import { formatDubaiDate } from "@/server/calculators/dates";
import { Figure, RecordField, RecordLinkButton, RecordScope, Sheet, SheetHeading, SheetNote, recordInputClass } from "@/components/record/kit";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { captureBenchmarkAction } from "../actions";

export function Benchmarks({ entries }: { entries: Awaited<ReturnType<typeof listBenchmarks>> }) {
  return (
    <RecordScope>
      <WorkspaceHeader
        title="Community benchmarks"
        summary="Fallback figures for tenancies without a captured index source."
        actions={<RecordLinkButton href="/renewals">Back to renewals</RecordLinkButton>}
      />
      <Sheet>
        <SheetHeading>Add a benchmark</SheetHeading>
        <SheetNote>Building figures take precedence over community figures. Review the official source before using an estimate.</SheetNote>
        <form action={captureBenchmarkAction} className="mt-4 flex flex-wrap items-end gap-3">
          <RecordField label="Community" required className="grow">
            <input name="community" required className={recordInputClass} placeholder="Dubai Marina" />
          </RecordField>
          <RecordField label="Building (optional)" className="grow">
            <input name="building" className={recordInputClass} placeholder="Marina Heights" />
          </RecordField>
          <RecordField label="Index average market rent (AED/yr)" required className="grow">
            <input name="marketRentAvg" type="number" min="1" step="1" required className={recordInputClass} placeholder="e.g. 96000" />
          </RecordField>
          <RecordSubmitButton pendingLabel="Saving…">Save benchmark</RecordSubmitButton>
        </form>
      </Sheet>
      <Sheet className="mt-5">
        <SheetHeading>Saved benchmarks</SheetHeading>
        {!entries.length && <SheetNote>No benchmarks captured. Add a reviewed community or building figure above.</SheetNote>}
        <ul className="divide-y divide-rule">
          {entries.map((entry) => (
            <li key={entry.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 text-sm">
              <span className="min-w-0 [overflow-wrap:anywhere]">{entry.community} · {entry.building || "Community-wide"}</span>
              <span><Figure amount={Number(entry.marketRentAvg)} /> per year</span>
              <span className="text-ink-soft">Captured <span className="figure">{formatDubaiDate(entry.capturedAt)}</span></span>
            </li>
          ))}
        </ul>
      </Sheet>
    </RecordScope>
  );
}
