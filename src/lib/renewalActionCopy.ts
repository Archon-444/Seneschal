import type { RenewalNextAction } from "@/server/services/renewalNextAction";

/** Presentation only: the existing case resolver still controls actions and destinations. */
type ActionCopy = Pick<RenewalNextAction, "code" | "label" | "approvalBlocked">;
export type RenewalActionAccess = { canWrite: boolean; canDecide: boolean };

export function canActOnRenewal(action: ActionCopy, access: RenewalActionAccess): boolean {
  if (action.approvalBlocked) return access.canDecide;
  if (["CAPTURE_INDEX", "VERIFY_INDEX_SOURCE", "OPEN_CASE", "PREPARE_TERMS", "SEND_OFFER", "REVIEW_DELIVERY"].includes(action.code)) {
    return access.canWrite;
  }
  if (["ADD_SERVICE_EVIDENCE", "SERVE_NOTICE", "COMPLETE_RENEWAL"].includes(action.code)) {
    return access.canDecide;
  }
  return true;
}

export function renewalActionLinkText(action: ActionCopy, access?: RenewalActionAccess): string {
  if (access && !canActOnRenewal(action, access)) return "View next step";
  if (action.approvalBlocked) return "Review owner sign-off";
  if (action.code === "ADD_SERVICE_EVIDENCE") return "Attach proof of notice delivery";
  if (action.code === "COMPLETE_RENEWAL") return "Create successor tenancy";
  if (action.code === "AWAIT_TENANT") return "Review tenant response status";
  if (action.code === "REVIEW_COMPLETED_CASE") return "View completion receipt";
  if (action.code === "NO_ACTION") return "View renewal record";
  return action.label;
}
