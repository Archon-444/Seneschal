import { formatDubaiDate, formatDubaiDayMonth } from "@/server/calculators/dates";
import type { GateState, Lifeline as LifelineModel, LifelineStep } from "@/server/services/lifeline";
import { Figure, Sheet } from "./kit";

// The tenancy lifeline: the whole term on top (cheques, today, the notice gate,
// the next term), the renewal window zoomed underneath with each step on file.
// Desktop draws lanes; below lg, and for assistive tech, it is a dated list.
// The lanes carry data-visual-mask: their positions move with today, so the
// visual contract masks them the way it masks dates.

const pct = (value: number) => `${(value * 100).toFixed(3)}%`;

const GATE_BG: Record<GateState, string> = { OPEN: "bg-gate-open", MET: "bg-onfile", MISSED: "bg-gap", CLOSED: "bg-ink-muted" };
const GATE_TEXT: Record<GateState, string> = { OPEN: "text-gate-open", MET: "text-onfile", MISSED: "text-gap", CLOSED: "text-ink-muted" };

export function Lifeline({ line, className = "" }: { line: LifelineModel; className?: string }) {
  const { term, window, gate } = line;
  return (
    <Sheet label="Tenancy lifeline" className={`relative ${className}`}>
      <div aria-hidden="true" className="hidden lg:block">
        <div className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-x-4">
          <div />
          <div className="relative h-5 text-[11px] text-ink-muted" data-visual-mask>
            {term.ticks.map((tick) => (
              <span key={tick.at} className="figure absolute top-0" style={{ left: pct(tick.at) }}>
                {tick.label}
              </span>
            ))}
          </div>

          <LaneLabel title="Term" detail={`${formatDubaiDayMonth(term.start)} – ${formatDubaiDate(term.end)}`} />
          <div className="relative h-16" data-visual-mask>
            {term.ticks.map((tick) => (
              <span key={tick.at} className="absolute inset-y-0 w-px bg-rule" style={{ left: pct(tick.at) }} />
            ))}
            <span className="absolute inset-y-0 bg-desk/70" style={{ left: pct(term.window.left), width: pct(term.window.right - term.window.left) }} />
            <span className="absolute top-7 h-2 rounded-[1px] bg-sheet-line" style={{ left: pct(term.bar.left), width: pct(term.bar.right - term.bar.left) }} />
            {term.elapsed != null && (
              <span className="absolute top-7 h-2 rounded-[1px] bg-ink-muted" style={{ left: pct(term.bar.left), width: pct(term.elapsed - term.bar.left) }} />
            )}
            {term.next && (
              <>
                <span
                  className={`absolute top-[1.6rem] h-2.5 rounded-[1px] border-[1.5px] ${term.next.agreed ? "border-solid border-onfile" : "border-dashed border-ink-muted"}`}
                  style={{ left: `calc(${pct(term.next.left)} + 2px)`, width: `calc(${pct(term.next.right - term.next.left)} - 2px)` }}
                />
                <span
                  className="figure absolute top-2 whitespace-nowrap text-[11px] text-ink-soft"
                  style={term.next.left > 0.72 ? { right: 0 } : { left: `calc(${pct(term.next.left)} + 6px)` }}
                >
                  {term.next.agreed ? "agreed" : "offered"} · <Figure amount={term.next.annualRent} /> →
                </span>
              </>
            )}
            {term.cheques.map((cheque) => (
              <span
                key={cheque.seq}
                title={`${cheque.label} · ${formatDubaiDate(cheque.dueDate)}`}
                className={`absolute top-[1.55rem] h-3 w-3 -translate-x-1/2 rounded-full ${
                  cheque.state === "CLEARED" ? "bg-onfile"
                    : cheque.state === "LATE" || cheque.state === "BOUNCED" ? "bg-gap"
                    : cheque.state === "DEPOSITED" || cheque.state === "RECEIVED" ? "bg-pending"
                    : "border-[1.5px] border-ink-soft bg-white"
                }`}
                style={{ left: pct(cheque.at) }}
              />
            ))}
            <GatePost at={term.gate} state={gate.state} className="top-3 h-10" />
            {term.today != null && (
              <>
                <span className="absolute inset-y-0 w-px bg-ink" style={{ left: pct(term.today) }} />
                <span className="figure absolute bottom-0 -translate-x-1/2 bg-white px-1 text-[10.5px] text-ink" style={{ left: pct(term.today) }}>
                  today
                </span>
              </>
            )}
          </div>

          <div />
          <svg className="block h-6 w-full" viewBox="0 0 100 24" preserveAspectRatio="none" data-visual-mask>
            <path
              d={`M${term.window.left * 100} 0 L0 24 M${term.window.right * 100} 0 L100 24`}
              stroke="var(--color-sheet-line)"
              strokeWidth="1"
              fill="none"
              vectorEffect="non-scaling-stroke"
            />
          </svg>

          <LaneLabel title="Renewal window" detail={`${formatDubaiDayMonth(window.from)} – ${formatDubaiDate(window.to)}`} />
          <div className="relative rounded-md border border-rule bg-desk/40" style={{ height: `${3.7 + window.rows * 2.5}rem` }} data-visual-mask>
            {window.ticks.map((tick) => (
              <span key={tick.at} className="absolute bottom-0 top-0" style={{ left: pct(tick.at) }}>
                <span className="absolute top-5 bottom-0 w-px bg-rule" />
                <span className="figure absolute top-1 whitespace-nowrap pl-1 text-[10.5px] text-ink-muted">{tick.label}</span>
              </span>
            ))}
            <span className="absolute left-0 right-0 top-[2.75rem] h-0.5 bg-sheet-line" />
            <span className="absolute left-0 top-[2.75rem] h-0.5 bg-ink" style={{ width: pct(window.progress) }} />
            {window.today != null && (
              <>
                <span className="absolute top-5 h-[1.6rem] w-0.5 bg-ink" style={{ left: pct(window.today) }} />
                <span className="figure absolute top-1 -translate-x-1/2 rounded-sm bg-ink px-1.5 text-[10.5px] leading-4 text-white" style={{ left: pct(window.today) }}>
                  {formatDubaiDayMonth(line.today)}
                </span>
              </>
            )}
            {window.steps.map((step) =>
              step.gate ? (
                <GatePost key={step.key} at={step.at} state={gate.state} className="top-[1.55rem] h-[1.75rem]" />
              ) : (
                <span
                  key={step.key}
                  className={`absolute top-[2.3rem] h-3.5 w-3.5 -translate-x-1/2 rounded-full ${step.done ? "bg-onfile" : "border-[1.5px] border-ink-soft bg-white"}`}
                  style={{ left: pct(step.at) }}
                />
              ),
            )}
            {window.steps.map((step) => (
              <StepLabel key={`label-${step.key}`} step={step} gate={step.gate ? gate.state : null} />
            ))}
          </div>
        </div>
      </div>

      {/* The list reading: shown below lg, kept for assistive tech above it.
          Anchored inside the lanes so its (masked) date text sits under the
          lanes' own visual mask rather than over the content below. */}
      <div className="lg:sr-only lg:left-[11rem] lg:top-10">
        <h2 className="mb-2 font-slab text-[17px] font-semibold">Lifeline</h2>
        <p className="mb-3 text-[13px] text-ink-soft">
          Term <span className="figure">{formatDubaiDate(term.start)}</span> to <span className="figure">{formatDubaiDate(term.end)}</span>
          {term.next && (
            <>
              {" · "}
              {term.next.agreed ? "agreed" : "offered"} next term at <Figure amount={term.next.annualRent} />
            </>
          )}
        </p>
        <ol className="space-y-0">
          {window.steps.map((step) => (
            <li key={step.key} className="grid grid-cols-[6.75rem_1fr] gap-3 border-t border-rule py-2 text-[13.5px]">
              <span className="figure whitespace-nowrap text-ink-soft">{formatDubaiDate(step.date)}</span>
              <span>
                <span className={`font-semibold ${step.gate ? GATE_TEXT[gate.state] : "text-ink"}`}>
                  {step.labels.join(", ")}
                  {!step.done && !step.gate && <span className="font-normal text-ink-muted"> · awaited</span>}
                </span>
                {(step.detail || step.amount != null) && (
                  <span className="block text-[12.5px] text-ink-soft">
                    {step.detail}
                    {step.detail && step.amount != null && " · "}
                    {step.amount != null && <Figure amount={step.amount} />}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </Sheet>
  );
}

function LaneLabel({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="flex flex-col justify-center gap-0.5">
      <span className="text-[13px] font-semibold text-ink">{title}</span>
      <span className="figure text-[11px] text-ink-muted">{detail}</span>
    </div>
  );
}

function GatePost({ at, state, className }: { at: number; state: GateState; className: string }) {
  return (
    <span className={`absolute w-0.5 ${GATE_BG[state]} ${className}`} style={{ left: pct(at) }}>
      <span className={`absolute left-0 top-0 h-1.5 w-2 ${GATE_BG[state]}`} />
    </span>
  );
}

const ROW_TOP = ["3.55rem", "6.05rem", "8.55rem"] as const;

function StepLabel({ step, gate }: { step: LifelineStep; gate: GateState | null }) {
  return (
    <span
      className={`absolute flex flex-col gap-0.5 whitespace-nowrap ${step.alignEnd ? "-translate-x-full items-end text-right" : ""}`}
      style={{ left: step.alignEnd ? `calc(${pct(step.at)} + 0.45rem)` : `calc(${pct(step.at)} - 0.45rem)`, top: ROW_TOP[step.row] }}
    >
      <b className={`text-[12.5px] font-semibold ${gate ? GATE_TEXT[gate] : "text-ink"}`}>{step.label}</b>
      <span className="text-[11.5px] text-ink-soft">
        <span className="figure">{formatDubaiDayMonth(step.date)}</span>
        {step.detail && <> · {step.detail}</>}
        {step.amount != null && (
          <>
            {" · "}
            <Figure amount={step.amount} />
          </>
        )}
      </span>
    </span>
  );
}
