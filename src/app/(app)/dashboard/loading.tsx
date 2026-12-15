import { RecordScope } from "@/components/record/kit";

// Match the task list and desktop preview while the scoped records load.
function SheetBlock({ rows }: { rows: number }) {
  return (
    <div className="rounded-md border border-sheet-line bg-white px-5 py-5 sm:px-6">
      <div className="mb-4 h-5 w-32 rounded-sm bg-rule" />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="border-t border-rule py-5">
          <div className="h-3.5 w-full max-w-md rounded-sm bg-rule" />
          <div className="mt-2 h-3 w-1/2 rounded-sm bg-rule" />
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
        <div className="mb-10 h-7 w-24 rounded-sm bg-sheet-line" />
        <div className="mb-4 h-9 w-full max-w-xs rounded-sm bg-rule" />
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <SheetBlock rows={6} />
          <div className="hidden lg:block"><SheetBlock rows={4} /></div>
        </div>
      </div>
    </RecordScope>
  );
}
