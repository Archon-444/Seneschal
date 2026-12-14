import { RecordScope } from "@/components/record/kit";

// Shape-matches the Desk (title, two sheets side by side, then the 30-day
// sheet) so the loading state doesn't reflow on arrival. Record register only.
function SheetBlock({ rows }: { rows: number }) {
  return (
    <div className="rounded-md border border-sheet-line bg-white px-5 py-5 sm:px-6">
      <div className="mb-4 h-5 w-32 rounded-sm bg-rule" />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="border-t border-rule py-3">
          <div className="h-3.5 w-full max-w-md rounded-sm bg-rule" />
        </div>
      ))}
    </div>
  );
}

export default function Loading() {
  return (
    <RecordScope>
      <div role="status" aria-busy="true" className="motion-safe:animate-pulse">
        <span className="sr-only">Loading the desk</span>
        <div className="mb-6 h-7 w-24 rounded-sm bg-sheet-line" />
        <div className="grid gap-4 xl:grid-cols-2">
          <SheetBlock rows={6} />
          <SheetBlock rows={6} />
        </div>
        <div className="mt-4">
          <SheetBlock rows={4} />
        </div>
      </div>
    </RecordScope>
  );
}
