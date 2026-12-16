import { describe, expect, it } from "vitest";
import { renewalActionLinkText } from "@/lib/renewalActionCopy";

describe("renewal action wording", () => {
  it("names the proof, write action and available receipt distinctly", () => {
    expect(renewalActionLinkText({ code: "ADD_SERVICE_EVIDENCE", label: "Add service evidence" })).toBe("Attach proof of notice delivery");
    expect(renewalActionLinkText({ code: "COMPLETE_RENEWAL", label: "Complete renewal" })).toBe("Create successor tenancy");
    expect(renewalActionLinkText({ code: "REVIEW_COMPLETED_CASE", label: "Review completed renewal" })).toBe("View completion receipt");
  });
  it("does not promise a successor when owner sign-off is required", () => {
    expect(renewalActionLinkText({ code: "COMPLETE_RENEWAL", label: "Review owner sign-off", approvalBlocked: true })).toBe("Review owner sign-off");
  });
  it("does not label a reader’s link as a write action", () => {
    expect(renewalActionLinkText({ code: "COMPLETE_RENEWAL", label: "Complete renewal" }, { canWrite: false, canDecide: false })).toBe("View next step");
  });
});
