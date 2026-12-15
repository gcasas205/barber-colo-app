"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { when } from "../_reservar/turno-text";
import { cancelLinkAction, confirmLinkAction, openLinkAction, rescheduleLinkAction, type LinkResult } from "./actions";
import { LinkContent, type LinkApi, type LinkState } from "./LinkContent";

const NETWORK: LinkResult<never> = { ok: false, error: "TRY_AGAIN" };
const INVALID: LinkState = { kind: "invalid" };

/** El token está después de `#`: el servidor nunca lo ve en la dirección (RNF-1, RNF-2). */
const readToken = () => window.location.hash.slice(1);

/**
 * Spec 005, RF-11 a RF-17: lee el token en el dispositivo, abre el turno y lleva el estado de la página.
 * Si el enlace deja de servir en el medio (lo canceló Colo, se terminó), pasa a "ya no es válido".
 */
export function LinkClient({ whatsapp }: { whatsapp: string }) {
  const [state, setState] = useState<LinkState>({ kind: "loading" });
  const token = useRef("");

  const load = useCallback(async () => {
    token.current = readToken();
    if (!token.current) return setState(INVALID);
    try {
      const r = await openLinkAction(token.current);
      setState(r.ok ? { kind: "open", open: r.value, message: null } : INVALID);
    } catch {
      setState({ kind: "error" });
    }
  }, []);

  useEffect(() => {
    const reload = () => (setState({ kind: "loading" }), void load());
    queueMicrotask(() => void load());
    window.addEventListener("hashchange", reload);
    return () => window.removeEventListener("hashchange", reload);
  }, [load]);

  const api: LinkApi = {
    retry: () => (setState({ kind: "loading" }), void load()),
    cancel: async (confirmLate) => {
      const r = await cancelLinkAction(token.current, confirmLate).catch(() => NETWORK);
      if (r.ok) setState({ kind: "cancelled", late: r.value.late });
      else if (r.error === "INVALID") setState(INVALID);
      return r;
    },
    reschedule: async (start, confirmLate) => {
      const r = await rescheduleLinkAction(token.current, start, confirmLate).catch(() => NETWORK);
      if (r.ok) setState({ kind: "open", open: r.value, message: `Listo: tu turno pasó al ${when(r.value.turno.start).toLowerCase()}.` });
      else if (r.error === "INVALID") setState(INVALID);
      return r;
    },
    confirm: async () => {
      const r = await confirmLinkAction(token.current).catch(() => NETWORK);
      if (r.ok) {
        const confirmed = r.value.turno.status === "confirmed";
        setState({ kind: "open", open: r.value, message: confirmed ? "Listo: confirmaste tu turno." : null });
      } else if (r.error === "INVALID") setState(INVALID);
      return r;
    },
  };

  return <LinkContent state={state} whatsapp={whatsapp} api={api} />;
}
