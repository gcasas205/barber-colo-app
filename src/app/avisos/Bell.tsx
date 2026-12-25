"use client";

import { Bell as BellIcon, X } from "lucide-react";
import Link from "next/link";
import { type ReactNode, type Ref, useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/ui/Button";
import { recentAvisosAction, markReadAction, unreadCountAction } from "./actions";
import type { AvisoView } from "./aviso-view";
import { AvisoMarks, timeAgo } from "./AvisosList";
import { popoverMaxHeight, popoverPosition } from "./popover";
import { NOTICES_CHANGED } from "./push-client";

/** Una cantidad recién leída del servidor no se vuelve a pedir al mostrarse. */
const FRESH_MS = 5_000;

/** RF-14: lo que dice el botón en palabras ("Avisos, 3 sin leer"). */
export const bellLabel = (count: number) => (count > 0 ? `Avisos, ${count} sin leer` : "Avisos");

/** RF-14: el botón de avisos con la cantidad de no leídos ("9+" desde 10). Abre la ventana de avisos. */
export function BellView({
  count,
  open = false,
  controls,
  onToggle,
  buttonRef,
}: {
  count: number;
  open?: boolean;
  controls?: string;
  onToggle?: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label={bellLabel(count)}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      onClick={onToggle}
      className="relative grid min-h-[52px] min-w-[52px] shrink-0 place-items-center rounded-[var(--radius-control)] hover:bg-[rgb(243_245_244/0.12)] aria-expanded:bg-[rgb(243_245_244/0.18)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-sobre-esmalte active:scale-[0.97]"
    >
      <BellIcon aria-hidden size={24} strokeWidth={2.5} />
      {count > 0 ? (
        <span
          data-count
          aria-hidden
          className="cifra absolute right-1 top-1 grid min-h-[20px] min-w-[20px] place-items-center rounded-full bg-poste px-1 text-[12px] font-bold leading-none text-white"
        >
          {count > 9 ? "9+" : count}
        </span>
      ) : null}
    </button>
  );
}

type PanelState = "loading" | "ready" | "failed";

/**
 * La ventana de la campana (presentación): los últimos avisos, cada uno lleva a donde corresponde, y "Ver todos" lleva
 * a la bandeja. El rojo queda solo para el contador de la campana.
 */
export function AvisosPanel({
  id,
  state,
  items,
  now,
  onClose,
  onRetry,
}: {
  id: string;
  state: PanelState;
  items: AvisoView[];
  now: number;
  onClose: () => void;
  onRetry: () => void;
}) {
  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between gap-3 px-4 pt-2">
        <h2 id={id} className="text-[20px] font-bold">
          Avisos
        </h2>
        <button
          type="button"
          aria-label="Cerrar los avisos"
          onClick={onClose}
          className="-mr-2 grid min-h-[52px] min-w-[52px] place-items-center rounded-full hover:bg-esmalte-100 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-poste"
        >
          <X aria-hidden size={24} strokeWidth={2.5} />
        </button>
      </div>
      {state === "failed" ? (
        <div className="flex flex-col items-start gap-3 px-4 pb-4">
          <p role="alert" className="font-bold">
            No pudimos traer los avisos.
          </p>
          <Button variant="secundario" onClick={onRetry}>
            Reintentar
          </Button>
        </div>
      ) : state === "loading" ? (
        <p role="status" className="px-4 pb-4 text-tinta-suave">
          Buscando avisos…
        </p>
      ) : items.length === 0 ? (
        <div className="flex flex-col gap-1 px-4 pb-4">
          <p role="status" className="text-[17px]">
            No tenés avisos.
          </p>
          <p className="text-tinta-suave">Acá vas a ver los cambios de tus turnos.</p>
        </div>
      ) : (
        <ul className="flex flex-col">
          {items.map((i) => (
            <li key={i.id} className="border-t-2 border-linea">
              <Link
                href={i.url}
                prefetch={false}
                onClick={onClose}
                className={
                  "flex flex-col gap-1 px-4 py-3 hover:bg-esmalte-100 focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-poste" +
                  (i.unread ? " shadow-[inset_4px_0_0_var(--esmalte-800)]" : "")
                }
              >
                <span className="flex flex-wrap items-center justify-between gap-x-3">
                  <span className="text-[17px] font-bold">{i.title}</span>
                  <span className="text-[14px] text-tinta-suave">{timeAgo(i.createdAt, now)}</span>
                </span>
                <span>{i.body}</span>
                <AvisoMarks aviso={i} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Link
        href="/avisos"
        prefetch={false}
        onClick={onClose}
        className="flex min-h-[52px] items-center justify-center border-t-2 border-linea px-4 font-bold underline decoration-2 underline-offset-4 focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-poste"
      >
        Ver todos los avisos
      </Link>
    </div>
  );
}

/** La ventana, ya posicionada, dentro de su chapa. */
export function AvisosPopover({
  place,
  panelRef,
  id,
  labelledBy,
  children,
}: {
  place: { top: number; left: number; width: number };
  panelRef: Ref<HTMLDivElement>;
  id: string;
  labelledBy: string;
  children: ReactNode;
}) {
  return (
    <div
      ref={panelRef}
      id={id}
      role="dialog"
      aria-modal="false"
      aria-labelledby={labelledBy}
      style={{
        top: place.top,
        left: place.left,
        width: place.width,
        maxHeight: popoverMaxHeight(place.top),
      }}
      className="avisos-abre fixed z-50 overflow-y-auto overscroll-contain rounded-[var(--radius-chapa)] bg-chapa text-tinta shadow-[inset_0_0_0_1px_var(--linea),0_18px_32px_-14px_rgb(14_23_41/0.5)]"
    >
      {children}
    </div>
  );
}

/**
 * RF-14, RF-16: la campana del marco. Se pone al día sin recargar la pantalla cuando llega un push (mensaje del
 * service worker), cuando se lee la bandeja y al volver a mostrarse (Next guarda las pantallas, MEMORY).
 * Al tocarla abre una ventana flotante con los últimos avisos, sin ir a otra pantalla (pedido de Gonzalo, 2026-12-25).
 * No es un modal (un aviso no necesita interrumpir): se cierra tocando afuera, con Esc o con la X, y el foco vuelve
 * al botón. Al abrirla marca como leídos los avisos que muestra (RF-15), igual que la bandeja.
 */
export function Bell({ initial, renderedAt }: { initial: number; renderedAt: number }) {
  const [state, setState] = useState({ initial, count: initial });
  // Next reusa la pantalla: si el servidor manda otra cantidad, manda esa.
  if (state.initial !== initial) setState({ initial, count: initial });

  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<{
    state: PanelState;
    items: AvisoView[];
    now: number;
  }>({ state: "loading", items: [], now: 0 });
  const [place, setPlace] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const titleId = useId();
  const openRef = useRef(false);
  useEffect(() => {
    openRef.current = open;
  }, [open]);

  const refreshCount = useCallback(() => {
    unreadCountAction()
      .then((count) => setState((s) => ({ ...s, count })))
      .catch(() => undefined);
  }, []);

  // Una respuesta vieja no pisa a una nueva.
  const latest = useRef(0);
  const load = useCallback(() => {
    const mine = ++latest.current;
    recentAvisosAction().then(
      (r) => {
        if (mine !== latest.current) return;
        if (!r)
          return setPanel((p) => ({
            ...p,
            state: p.state === "ready" ? "ready" : "failed",
          }));
        setPanel({ state: "ready", items: r.items, now: r.now });
        const unread = r.items.filter((i) => i.unread).map((i) => i.id);
        if (unread.length > 0) {
          markReadAction(unread)
            .then(() => window.dispatchEvent(new Event(NOTICES_CHANGED)))
            .catch(() => undefined);
        }
      },
      () =>
        mine === latest.current &&
        setPanel((p) => ({
          ...p,
          state: p.state === "ready" ? "ready" : "failed",
        })),
    );
  }, []);

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      if (!alive) return;
      refreshCount();
      if (openRef.current) load();
    };
    if (Date.now() - renderedAt > FRESH_MS) refreshCount();
    const onMessage = (e: MessageEvent) => {
      if ((e.data as { type?: string } | null)?.type === "notice") refresh();
    };
    const onVisible = () => document.visibilityState === "visible" && refreshCount();
    navigator.serviceWorker?.addEventListener("message", onMessage);
    window.addEventListener(NOTICES_CHANGED, refreshCount);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      navigator.serviceWorker?.removeEventListener("message", onMessage);
      window.removeEventListener(NOTICES_CHANGED, refreshCount);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [renderedAt, refreshCount, load]);

  // Al cerrar, una respuesta que todavía viene en camino ya no vale: no puede marcar leído lo que nunca se vio (RF-15).
  const dismiss = useCallback(() => {
    latest.current++;
    setOpen(false);
  }, []);
  const close = useCallback(() => {
    dismiss();
    if (popover.current?.contains(document.activeElement)) button.current?.focus();
  }, [dismiss]);

  useEffect(() => {
    if (!open) return;
    const position = () =>
      button.current &&
      setPlace(
        popoverPosition(button.current.getBoundingClientRect(), {
          width: window.innerWidth,
        }),
      );
    position();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!popover.current?.contains(t) && !button.current?.contains(t)) dismiss();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("resize", position);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("resize", position);
    };
  }, [open, close, dismiss]);

  function toggle() {
    if (open) return close();
    setPanel((p) => ({
      ...p,
      state: p.state === "ready" ? "ready" : "loading",
    }));
    load();
    setOpen(true);
  }

  return (
    <>
      <BellView count={state.count} open={open} controls={panelId} onToggle={toggle} buttonRef={button} />
      {open && place ? (
        <AvisosPopover place={place} panelRef={popover} id={panelId} labelledBy={titleId}>
          <AvisosPanel
            id={titleId}
            state={panel.state}
            items={panel.items}
            now={panel.now}
            onClose={close}
            onRetry={() => (setPanel((p) => ({ ...p, state: "loading" })), load())}
          />
        </AvisosPopover>
      ) : null}
    </>
  );
}
