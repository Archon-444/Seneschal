import Link from "next/link";
import { requireCtx } from "@/server/auth/request";
import { filterDesk, loadDesk } from "@/server/services/desk";
import { formatDubaiDate } from "@/server/calculators/dates";
import { RecordFootnote, RecordLinkButton, RecordScope } from "@/components/record/kit";
import { WorkspaceFilters, WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { DeskQueue } from "./DeskQueue";
import { GettingStarted } from "./GettingStarted";

export default async function DeskPage({ searchParams }: { searchParams: Promise<{ scope?: string }> }) {
  const ctx = await requireCtx();
  const { today, kpis, desk: all, activation, showTeamStep, canReport, showAssignments, canAssign, canReadProperties } = await loadDesk(ctx);
  const { scope } = await searchParams;
  const filter = showAssignments && (scope === "mine" || scope === "unassigned") ? scope : "team";
  const desk = filterDesk(all, filter);
  // On a new Desk the setup checklist already supplies the next action.
  const setupOnly = filter === "team" && activation && !activation.hasTenancy
    && !desk.team.length && !desk.chasing.length && !desk.ahead.length;
  const heading = filter === "mine" ? "On my desk" : filter === "unassigned" ? "Unassigned steps" : "Steps due";

  return (
    <RecordScope>
      <WorkspaceHeader
        title="Desk"
        summary={
          <>
            <span className="figure">{formatDubaiDate(today)}</span> · <span className="figure">{kpis.properties}</span>{" "}
            {kpis.properties === 1 ? "property" : "properties"} · <span className="figure">{kpis.tenancies}</span>{" "}
            {kpis.tenancies === 1 ? "tenancy" : "tenancies"} on file
          </>
        }
        actions={(canReport || canAssign) && (
          <div className="flex flex-wrap items-center gap-x-3 text-[13px] sm:gap-x-4">
            {canReport && <RecordLinkButton href="/reports">Monthly report</RecordLinkButton>}
            {canAssign && <Link href="/members/assignments" className="py-3 underline underline-offset-2 max-sm:flex max-sm:min-h-11 max-sm:items-center">Manage assignments</Link>}
          </div>
        )}
      />

      {activation && (
        <GettingStarted
          hasClient={activation.hasClient}
          hasTenancy={activation.hasTenancy}
          hasTeam={activation.hasTeam}
          showTeamStep={showTeamStep}
        />
      )}

      {showAssignments && !setupOnly && (
        <WorkspaceFilters
          label="Filter by follow-up assignment"
          items={(["team", "mine", "unassigned"] as const).map((key) => {
            const subset = filterDesk(all, key);
            return {
              href: key === "team" ? "/dashboard" : `/dashboard?scope=${key}`,
              label: { team: "Team", mine: "Mine", unassigned: "Unassigned" }[key],
              count: subset.team.length + subset.chasing.length + subset.ahead.length,
              active: filter === key,
            };
          })}
        />
      )}

      {!setupOnly && (
        <DeskQueue
          key={filter}
          desk={desk}
          heading={heading}
          canReadProperties={canReadProperties}
          canAssign={canAssign}
          filter={filter}
        />
      )}

      <RecordFootnote>
        Seneschal keeps the record and the evidence. It does not hold funds, broker deals, or give legal advice.
        Figures are rule-based; review before acting.
      </RecordFootnote>
    </RecordScope>
  );
}
