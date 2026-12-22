import Link from "next/link";
import { requireCtx } from "@/server/auth/request";
import { hasCapability } from "@/server/authz";
import { formatDubaiDateTime } from "@/server/calculators/dates";
import { deliveryOverview, listMyNotifications } from "@/server/services/notifications";
import { Chip, RecordScope, Sheet, SheetHeading, SheetNote } from "@/components/record/kit";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { navForRole } from "@/components/shell/nav";
import { ChevronDownIcon } from "@/components/icons";
import { notificationHref } from "@/components/shell/notificationHref";
import { markAllReadAction } from "./actions";

const CATEGORY_LABEL: Record<string, string> = {
  DEADLINES: "Deadlines",
  PAYMENTS: "Payments",
  RENEWALS: "Renewals",
  PROOFS: "Proof requests",
  RISK: "Risk flags",
  DIGEST: "Summary",
};

export default async function NotificationsPage() {
  const ctx = await requireCtx();
  const [{ items, nextCursor }, delivery] = await Promise.all([
    listMyNotifications(ctx, { limit: 100 }),
    hasCapability(ctx, "workspace.manage") ? deliveryOverview(ctx) : null,
  ]);
  const nav = navForRole(ctx.role);
  const unread = items.filter((item) => !item.readAt).length;
  // The feed puts unread items first, including categories muted in the bell.
  const moreUnreadPossible = nextCursor && unread === items.length;

  return (
    <RecordScope>
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <WorkspaceHeader
          title="Notifications"
          summary={<>{unread ? <><span className="figure">{unread}{moreUnreadPossible && "+"}</span> unread · </> : null}
            {nextCursor ? "Showing 100 notifications, unread first." : "Your in-app messages, unread first."}</>}
          actions={unread > 0 && (
            <form action={markAllReadAction}>
              <RecordSubmitButton variant="secondary" pendingLabel="Marking as read…">Mark all read</RecordSubmitButton>
            </form>
          )}
        />

        {delivery && (
          <details className="mb-5 rounded-md border border-sheet-line bg-white">
            <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-medium text-ink">
              Workspace delivery · {delivery.queued} queued · {delivery.failureCount} failed
            </summary>
            <p className="px-4 pb-3 text-xs text-ink-soft">
              Queued messages include pending retries. Failures show the {delivery.failureCount > 20 ? "20 most recent" : "recorded"} unsuccessful sends, ordered by request time.
            </p>
            <ul className="divide-y divide-rule">
              {delivery.failures.map((failure) => (
                <li key={failure.id} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 text-sm">
                  <span className="break-words text-ink">
                    {failure.templateCode?.replace(/_v[0-9]+$/, "").replaceAll("_", " ") ?? "Message"} · {failure.channel}
                  </span>
                  <span className="text-xs text-ink-soft">{formatDubaiDateTime(failure.createdAt)} · {failure.id.slice(0, 8)}</span>
                </li>
              ))}
            </ul>
          </details>
        )}

        {items.length === 0 ? (
          <Sheet>
            <SheetHeading>All caught up</SheetHeading>
            <SheetNote>New updates and reminders will appear here.</SheetNote>
          </Sheet>
        ) : (
          <ul className="divide-y divide-rule rounded-md border border-sheet-line bg-white">
            {items.map((item) => {
              const href = notificationHref(item, nav);
              const content = (
                <>
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-soft">
                      {!item.readAt && <Chip tone="pending">Unread</Chip>}
                      {item.urgent && <Chip tone="gap">Urgent</Chip>}
                      {CATEGORY_LABEL[item.category ?? ""]}
                      <time className="figure sm:ml-auto" dateTime={item.createdAt.toISOString()}>{formatDubaiDateTime(item.createdAt)}</time>
                    </div>
                    <p className={item.readAt ? "text-sm" : "text-sm font-semibold"}>{item.subject ?? "Notification"}</p>
                    {item.bodyRef && <p className="mt-1 whitespace-pre-line text-[13px] leading-relaxed text-ink-soft">{item.bodyRef}</p>}
                  </div>
                  {href && <ChevronDownIcon aria-hidden width={16} height={16} className="shrink-0 -rotate-90 text-ink-soft" />}
                </>
              );
              const row = `flex items-center gap-3 border-l-[3px] px-4 py-4 ${item.readAt ? "border-transparent" : item.urgent ? "border-gap" : "border-gold-500"}`;
              return (
                <li key={item.id}>
                  {href ? <Link href={href} className={`${row} hover:bg-desk`}>{content}</Link> : <div className={row}>{content}</div>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </RecordScope>
  );
}
