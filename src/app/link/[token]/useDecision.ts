"use client";

import { unstable_rethrow } from "next/navigation";
import { useActionState, useRef } from "react";
import type { ApprovalDecisionState, OfferResponseState, SubmitState } from "./actions";

type Unconfirmed = { status: "unconfirmed" };

// A lost response can follow a committed decision or upload. Keep the draft
// in this tab and wait for an explicit submission. Never replay the request.
export function useDecision<T extends ApprovalDecisionState | OfferResponseState | SubmitState>(
  save: (previous: T, data: FormData) => Promise<T>,
  initial: Awaited<T>,
) {
  const inFlight = useRef(false);
  const [state, dispatch, pending] = useActionState<T | Unconfirmed, FormData>(
    async (previous, data) => {
      try {
        return await save(previous.status === "unconfirmed" ? initial : previous, data);
      } catch (error) {
        unstable_rethrow(error);
        return { status: "unconfirmed" };
      } finally {
        inFlight.current = false;
      }
    },
    initial,
  );

  function submit(data: FormData) {
    // Guard the interval before React paints the disabled controls too.
    if (inFlight.current || pending || state.status === "done") return;
    inFlight.current = true;
    dispatch(data);
  }

  return [state, submit, pending] as const;
}
