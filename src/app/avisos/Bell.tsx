"use client";

import { Bell as BellIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { unreadCountAction } from "./actions";
import { NOTICES_CHANGED } from "./push-client";

/** Una cantidad recién leída del servidor no se vuelve a pedir al mostrarse. */
const FRESH_MS = 5_000;

/** RF-14: el ícono de avisos con la cantidad de no leídos ("9+" desde 10). */
export function BellView({ count }: { count: number }) {
  return (
    <Link
      href="/avisos"
      aria-label={count > 0 ? `Avisos, ${count} sin leer` : "Avisos"}
      className="relative grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-[var(--radius-control)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-poste"
    >
      <BellIcon aria-hidden size={22} strokeWidth={2.5} />
      {count > 0 ? (
        <span
          data-count
          aria-hidden
          className="cifra absolute right-0.5 top-0.5 grid min-h-[20px] min-w-[20px] place-items-center rounded-full bg-poste px-1 text-[12px] font-bold leading-none text-white"
        >
          {count > 9 ? "9+" : count}
        </span>
      ) : null}
    </Link>
  );
}

/**
 * RF-14, RF-16: la campana del marco. Se pone al día sin recargar la pantalla cuando llega un push (mensaje del
 * service worker), cuando se lee la bandeja y al volver a mostrarse (Next guarda las pantallas, MEMORY).
 */
export function Bell({ initial, renderedAt }: { initial: number; renderedAt: number }) {
  const [state, setState] = useState({ initial, count: initial });
  // Next reusa la pantalla: si el servidor manda otra cantidad, manda esa.
  if (state.initial !== initial) setState({ initial, count: initial });

  useEffect(() => {
    let alive = true;
    const refresh = () =>
      unreadCountAction()
        .then((count) => alive && setState((s) => ({ ...s, count })))
        .catch(() => undefined);
    if (Date.now() - renderedAt > FRESH_MS) refresh();
    const onMessage = (e: MessageEvent) => {
      if ((e.data as { type?: string } | null)?.type === "notice") refresh();
    };
    const onVisible = () => document.visibilityState === "visible" && refresh();
    navigator.serviceWorker?.addEventListener("message", onMessage);
    window.addEventListener(NOTICES_CHANGED, refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      navigator.serviceWorker?.removeEventListener("message", onMessage);
      window.removeEventListener(NOTICES_CHANGED, refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [renderedAt]);

  return <BellView count={state.count} />;
}
