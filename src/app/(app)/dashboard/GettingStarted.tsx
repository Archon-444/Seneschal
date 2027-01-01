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
      detail: "Enter the name of the person or company whose portfolio you manage.",
      done: hasClient,
      href: "/clients#add-client",
      cta: "Add client",
    },
    {
      title: "Onboard your first tenancy",
      detail: "Use the Ejari details to record the property, rent and dates. You can add a client here too.",
      done: hasTenancy,
      href: "/onboarding/new",
      cta: "Add tenancy",
    },
    ...(showTeamStep
      ? [
          {
            title: "Invite your team",
            detail: "Give each colleague their own sign-in and choose what they can access.",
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
            <span className="figure">{doneCount}</span> of <span className="figure">{steps.length}</span> complete
          </>
        }
      >
        Set up your workspace
      </SheetHeading>
      <ol>
        {steps.map((step, i) => (
          <li key={step.title} className="grid grid-cols-[auto_1fr] items-start gap-x-3 gap-y-2 border-t border-rule py-3 first:border-t-0 first:pt-0 sm:grid-cols-[auto_1fr_auto]">
            <span aria-hidden className="figure w-5 pt-0.5 text-[13px] text-ink-muted">
              {i + 1}
            </span>
            <div className="min-w-0">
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
              <div className="col-start-2 sm:col-start-3">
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
