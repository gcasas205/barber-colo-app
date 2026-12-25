"use client";

import { Bell, CalendarClock, CalendarX2, Link2, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/ui/Button";
import { cx } from "@/ui/cx";
import { dismissAvisoAction, loadAvisosAction } from "./avisos-actions";
import { AVISOS_EVENT, badgeLabel, badgeText, popoverPosition, type Aviso } from "./avisos";

const ICON = {
  cancelled: { Icon: CalendarX2, tone: "text-alerta" },
  moved: { Icon: CalendarClock, tone: "text-espera" },
  linked: { Icon: Link2, tone: "text-tinta" },
  new: { Icon: Sparkles, tone: "text-espera" },
} as const;

/**
 * La ventana de avisos (presentación). Una lista de chapas simples: ícono y palabras, "Entendido" para los que se
 * descartan y "Ver" para los que llevan a un día o a una pantalla. Sin rojo: el rojo es solo el contador.
 */
export function AvisosPanel({
  id,
  avisos,
  state,
  onDismiss,
  onClose,
  onRetry,
}: {
  id: string;
  avisos: Aviso[];
  state: "loading" | "ready" | "failed";
  onDismiss: (a: Aviso) => void;
  onClose: () => void;
  onRetry: () => void;
}) {
  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between gap-3 px-4 pt-3">
        <h2 id={id} className="text-[20px] font-bold">
          Avisos
        </h2>
        <button
          type="button"
          aria-label="Cerrar los avisos"
          onClick={onClose}
          className="grid h-[52px] w-[52px] place-items-center rounded-full hover:bg-esmalte-100 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-poste"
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
            Probar de nuevo
          </Button>
        </div>
      ) : state === "loading" ? (
        <p role="status" className="px-4 pb-4 text-tinta-suave">
          Buscando avisos…
        </p>
      ) : avisos.length === 0 ? (
        <p role="status" className="px-4 pb-4 text-tinta-suave">
          No tenés avisos nuevos.
        </p>
      ) : (
        <ul className="flex flex-col pb-1">
          {avisos.map((a) => {
            const { Icon, tone } = ICON[a.icon];
            return (
              <li key={a.id} className="flex flex-col gap-2 border-t-2 border-linea px-4 py-4">
                <p className="flex items-start gap-3 font-bold">
                  <Icon aria-hidden size={22} strokeWidth={2.5} className={cx("mt-0.5 shrink-0", tone)} />
                  <span>{a.title}</span>
                </p>
                {a.detail ? <p className="pl-[34px] text-[15px] text-tinta-suave">{a.detail}</p> : null}
                {a.dismiss || a.href ? (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pl-[34px]">
                    {a.href ? (
                      <Link
                        href={a.href}
                        prefetch={false}
                        onClick={onClose}
                        className="inline-flex min-h-[52px] min-w-[52px] items-center justify-center font-bold underline decoration-2 underline-offset-4 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-poste"
                      >
                        Ver
                      </Link>
                    ) : null}
                    {a.dismiss ? (
                      <Button variant="secundario" onClick={() => onDismiss(a)}>
                        Entendido
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * La campanita del encabezado (pedido de Gonzalo, 2026-12-25): abre una ventana flotante con los avisos, sin ir a
 * otra pantalla. No es un modal (un aviso no necesita interrumpir): se cierra tocando afuera, con Esc o con la X, y el
 * foco vuelve al botón. Los avisos se piden al mostrarse la pantalla, al volver a ella y al abrir la ventana.
 */
export function AvisosBell() {
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ top: number; left: number; width: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const panelId = useId();

  // Una respuesta vieja no pisa a una nueva, y un aviso que ya se descartó no vuelve a aparecer por una respuesta que
  // se pidió antes de descartarlo.
  const latest = useRef(0);
  const dismissed = useRef(new Set<string>());
  const refresh = useCallback(() => {
    const mine = ++latest.current;
    loadAvisosAction().then(
      (list) => {
        if (mine !== latest.current) return;
        setAvisos(list.filter((a) => !dismissed.current.has(a.id)));
        setState("ready");
      },
      () => mine === latest.current && setState((s) => (s === "ready" ? s : "failed")),
    );
  }, []);

  useEffect(() => {
    refresh();
    const onVisible = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(AVISOS_EVENT, refresh);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(AVISOS_EVENT, refresh);
    };
  }, [refresh]);

  const close = useCallback(() => {
    setOpen(false);
    if (panel.current?.contains(document.activeElement)) button.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const place = () => button.current && setPlace(popoverPosition(button.current.getBoundingClientRect(), { width: window.innerWidth }));
    place();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("resize", place);
    };
  }, [open, close]);

  const count = avisos.length;
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={badgeLabel(count)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => {
          if (!open) refresh();
          setOpen(!open);
        }}
        className="relative grid h-[52px] w-[52px] shrink-0 place-items-center rounded-full hover:bg-[rgb(243_245_244/0.12)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-sobre-esmalte active:scale-[0.97]"
      >
        <Bell aria-hidden size={24} strokeWidth={2.25} />
        {count > 0 ? (
          <span aria-hidden className="cifra absolute right-1 top-1 grid h-5 min-w-5 place-items-center rounded-full bg-poste px-1 text-[12px] text-white">
            {badgeText(count)}
          </span>
        ) : null}
      </button>
      {open && place ? (
        <div
          ref={panel}
          id={panelId}
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          style={{ top: place.top, left: place.left, width: place.width }}
          className="avisos-abre fixed z-50 max-h-[min(70dvh,34rem)] overflow-y-auto overscroll-contain rounded-[var(--radius-chapa)] bg-chapa text-tinta shadow-[inset_0_0_0_1px_var(--linea),0_18px_32px_-14px_rgb(14_23_41/0.5)]"
        >
          <AvisosPanel
            id={titleId}
            avisos={avisos}
            state={state}
            onClose={close}
            onRetry={() => (setState("loading"), refresh())}
            onDismiss={(a) => {
              if (!a.dismiss) return;
              dismissed.current.add(a.id);
              setAvisos((list) => list.filter((x) => x.id !== a.id));
              dismissAvisoAction(a.dismiss.eventId).catch(() => (dismissed.current.delete(a.id), refresh()));
            }}
          />
        </div>
      ) : null}
    </>
  );
}
