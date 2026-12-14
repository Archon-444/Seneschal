import Link from "next/link";
import { Chip, RecordLinkButton, Sheet, SheetHeading } from "@/components/record/kit";

// First-run activation checklist, on the Desk. Rendered only while a step is
// outstanding and only for roles that can actually perform the steps
// (clients.write — gated by the caller); a completed workspace never sees it.

type Step = {
  title: string;
  detail: React.ReactNode;
  done: boolean;
  href: string;
  cta: string;
};

export function GettingStarted({
  hasClient,
  hasTenancy,
  hasTeam,
  showTeamStep,
}: {
  hasClient: boolean;
  hasTenancy: boolean;
  hasTeam: boolean;
  /** Only roles that can reach /members get the invite step. */
  showTeamStep: boolean;
}) {
  const steps: Step[] = [
    {
      title: "Add your first client",
      detail: "The owner (or owning entity) whose portfolio you oversee. Every property sits under a client.",
      done: hasClient,
      href: "/clients",
      cta: "Add client",
    },
    {
      title: "Onboard your first tenancy",
      detail: (
        <>
          Scan the contract to propose landlord, tenant, property and term for your review, or{" "}
          <Link href="/onboarding/new" className="text-ink underline underline-offset-2">
            enter them by hand
          </Link>
          . Nothing is written until you confirm.
        </>
      ),
      done: hasTenancy,
      href: "/imports",
      cta: "Scan contract",
    },
    ...(showTeamStep
      ? [
          {
            title: "Invite your team",
            detail: "Colleagues get their own sign-in and seat. Access is capability-scoped, never a shared login.",
            done: hasTeam,
            href: "/members",
            cta: "Invite",
          },
        ]
      : []),
  ];
  const doneCount = steps.filter((s) => s.done).length;
  if (doneCount === steps.length) return null;
  const firstPending = steps.findIndex((s) => !s.done);

  return (
    <Sheet label="Set up your workspace" className="mb-4">
      <SheetHeading
        meta={
          <>
            <span className="figure">{doneCount}</span> of <span className="figure">{steps.length}</span> on file
          </>
        }
      >
        Set up your workspace
      </SheetHeading>
      <ol>
        {steps.map((step, i) => (
          <li key={step.title} className="flex items-start gap-4 border-t border-rule py-3 first:border-t-0 first:pt-0">
            <span aria-hidden className="figure w-5 shrink-0 pt-0.5 text-[13px] text-ink-muted">
              {i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className={`text-[14px] font-semibold ${step.done ? "text-ink-muted" : "text-ink"}`}>{step.title}</p>
              {step.done ? (
                <div className="mt-1">
                  <Chip tone="onfile">Done</Chip>
                </div>
              ) : (
                <p className="mt-0.5 text-[13px] text-ink-soft">{step.detail}</p>
              )}
            </div>
            {!step.done && (
              <div className="shrink-0">
                <RecordLinkButton href={step.href} variant={i === firstPending ? "primary" : "secondary"}>
                  {step.cta}
                </RecordLinkButton>
              </div>
            )}
          </li>
        ))}
      </ol>
    </Sheet>
  );
}
