import Link from "next/link";
import { requireCtx } from "@/server/auth/request";
import { hasCapability } from "@/server/authz";
import { formatDubaiDateTime } from "@/server/calculators/dates";
import { deliveryOverview, listMyNotifications } from "@/server/services/notifications";
import { Button, DubaiDate, EmptyState, PageHeader } from "@/components/ui";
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
  const [{ items }, delivery] = await Promise.all([
    listMyNotifications(ctx, { limit: 100 }),
    hasCapability(ctx, "workspace.manage") ? deliveryOverview(ctx) : null,
  ]);
  const hasUnread = items.some((i) => !i.readAt);

  return (
    <>
      <PageHeader
        eyebrow="Account"
        title="Notifications"
        subtitle="Your in-app feed. Email and message delivery are tracked separately."
        actions={
          hasUnread ? (
            <form action={markAllReadAction}>
              <Button type="submit" variant="secondary">
                Mark all read
              </Button>
            </form>
          ) : undefined
        }
      />

      {delivery && (
        <details className="mb-5 rounded border border-line bg-white">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-navy-900">
            Workspace delivery · {delivery.queued} queued · {delivery.failureCount} failed
          </summary>
          <p className="px-4 pb-3 text-xs text-muted">
            Queued messages include pending retries. Failures show the {delivery.failureCount > 20 ? "20 most recent" : "recorded"} unsuccessful sends, ordered by request time.
          </p>
          <ul className="divide-y divide-line">
            {delivery.failures.map((failure) => (
              <li key={failure.id} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 text-sm">
                <span className="break-words text-navy-900">
                  {failure.templateCode?.replace(/_v[0-9]+$/, "").replaceAll("_", " ") ?? "Message"} · {failure.channel}
                </span>
                <span className="text-xs text-muted">{formatDubaiDateTime(failure.createdAt)} · {failure.id.slice(0, 8)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {items.length === 0 ? (
        <EmptyState title="All caught up" message="No notifications yet — Seneschal will flag things here as they need you." />
      ) : (
        <div className="divide-y divide-line overflow-hidden rounded border border-line bg-white">
          {items.map((it) => {
            const href = notificationHref(it);
            const tone = it.readAt
              ? "border-l-transparent"
              : it.urgent
                ? "border-l-claret-500 bg-claret-500/[0.04]"
                : "border-l-navy-900 bg-navy-50/60";
            const inner = (
              <>
                <div className="min-w-0 flex-1">
                  <div className={`text-sm ${it.readAt ? "text-muted" : "font-medium text-navy-900"}`}>
                    {it.subject ?? "Notification"}
                  </div>
                  {it.bodyRef && (
                    <p className="mt-1 whitespace-pre-line text-xs leading-relaxed text-muted">{it.bodyRef}</p>
                  )}
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-[12px] font-medium text-muted">
                    {CATEGORY_LABEL[it.category ?? ""] ?? ""}
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted"><DubaiDate value={it.createdAt} /></div>
                </div>
                {href && (
                  <ChevronDownIcon
                    width={16}
                    height={16}
                    className="mt-0.5 shrink-0 -rotate-90 text-muted transition-colors group-hover:text-navy-700"
                  />
                )}
              </>
            );
            const base = `flex items-start gap-4 border-l-2 px-4 py-3.5 ${tone}`;
            return href ? (
              <Link key={it.id} href={href} className={`group ${base} transition-colors hover:bg-ivory-100`}>
                {inner}
              </Link>
            ) : (
              <div key={it.id} className={base}>
                {inner}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
