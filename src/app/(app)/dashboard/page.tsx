import Link from "next/link";
import { requireCtx } from "@/server/auth/request";
import { filterDesk, loadDesk } from "@/server/services/desk";
import { formatDubaiDate } from "@/server/calculators/dates";
import { RecordFootnote, RecordLinkButton, RecordScope } from "@/components/record/kit";
import { DeskQueue } from "./DeskQueue";
import { GettingStarted } from "./GettingStarted";

export default async function DeskPage({ searchParams }: { searchParams: Promise<{ scope?: string }> }) {
  const ctx = await requireCtx();
  const { today, kpis, desk: all, activation, showTeamStep, canReport, showAssignments, canAssign, canReadProperties } = await loadDesk(ctx);
  const { scope } = await searchParams;
  const filter = showAssignments && (scope === "mine" || scope === "unassigned") ? scope : "team";
  const desk = filterDesk(all, filter);
  const heading = filter === "mine" ? "On my desk" : filter === "unassigned" ? "Unassigned steps" : "Steps due";

  return (
    <RecordScope>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-slab text-[28px] font-semibold leading-tight text-ink">Desk</h1>
          <p className="mt-1 text-[13.5px] text-ink-soft">
            <span className="figure">{formatDubaiDate(today)}</span> · <span className="figure">{kpis.properties}</span>{" "}
            {kpis.properties === 1 ? "property" : "properties"} · <span className="figure">{kpis.tenancies}</span>{" "}
            {kpis.tenancies === 1 ? "tenancy" : "tenancies"} on file
          </p>
        </div>
        {(canReport || canAssign) && (
          <div className="flex flex-wrap items-center gap-x-4 text-[13px]">
            {canReport && <RecordLinkButton href="/reports">Monthly report</RecordLinkButton>}
            {canAssign && <Link href="/members/assignments" className="py-3 underline underline-offset-2">Manage assignments</Link>}
          </div>
        )}
      </header>

      {activation && (
        <GettingStarted
          hasClient={activation.hasClient}
          hasTenancy={activation.hasTenancy}
          hasTeam={activation.hasTeam}
          showTeamStep={showTeamStep}
        />
      )}

      {showAssignments && (
        <nav aria-label="Filter by follow-up assignment" className="mb-4 flex flex-wrap items-center gap-x-5 border-b border-rule text-[13.5px]">
          {(["team", "mine", "unassigned"] as const).map((key) => {
            const subset = filterDesk(all, key);
            return (
              <a key={key} href={key === "team" ? "/dashboard" : `/dashboard?scope=${key}`}
                aria-current={filter === key ? "page" : undefined}
                className={`border-b-2 py-3 ${filter === key ? "border-ink font-semibold text-ink" : "border-transparent text-ink-soft hover:underline"}`}>
                {{ team: "Team", mine: "Mine", unassigned: "Unassigned" }[key]}{" "}
                <span className="figure">{subset.team.length + subset.chasing.length + subset.ahead.length}</span>
              </a>
            );
          })}
        </nav>
      )}

      <DeskQueue
        key={filter}
        desk={desk}
        heading={heading}
        canReadProperties={canReadProperties}
        canAssign={canAssign}
        filtered={filter !== "team"}
      />

      <RecordFootnote>
        Seneschal keeps the record and the evidence. It does not hold funds, broker deals, or give legal advice.
        Figures are rule-based; review before acting.
      </RecordFootnote>
    </RecordScope>
  );
}
