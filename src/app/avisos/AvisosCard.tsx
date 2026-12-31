"use client";

import { BellOff, BellRing, ChevronDown, CircleCheck, Share, SquarePlus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { pushSetupState, type NoticeAudience, type PushSetupState } from "@/modules/notifications";
import { Button } from "@/ui/Button";
import { Plate } from "@/ui/Plate";
import { removeSubscriptionAction, saveSubscriptionAction, sendTestAction } from "./actions";
import { currentSubscription, keyBytes, SW_URL } from "./push-client";

/** RF-5: cerrada en Inicio o en la agenda, no vuelve por 30 días en ese celular. */
const CLOSED_KEY = "avisos-tarjeta-cerrada-hasta";
const CLOSED_MS = 30 * 86_400_000;

type ViewProps = {
  state: PushSetupState;
  audience: NoticeAudience;
  busy: boolean;
  message: string | null;
  dismissible: boolean;
  onActivate: () => void;
  onTest: () => void;
  onDisable: () => void;
  onClose: () => void;
};

const WHY: Record<NoticeAudience, string> = {
  customer: "Te avisamos al celular si Colo cambia o cancela tu turno, aunque la app esté cerrada.",
  barber: "Te avisamos al celular cuando un cliente reserva, cancela o cambia un turno, aunque la app esté cerrada.",
};

/** Lo que se ve en cada estado (RF-2 a RF-10). Sin claves de push (caso 18), nada. */
export function AvisosCardView(p: ViewProps) {
  if (p.state === "off") return null;
  return (
    <Plate className="flex flex-col gap-3 p-5" aria-label="Avisos en el celular">
      <div className="flex items-start justify-between gap-3">
        <h2 className="inline-flex items-center gap-2 text-[20px] font-bold">
          {p.state === "active" ? <CircleCheck aria-hidden size={22} strokeWidth={2.5} className="text-ok" /> : null}
          {p.state === "denied" || p.state === "unsupported" ? <BellOff aria-hidden size={22} strokeWidth={2.5} /> : null}
          {p.state === "can_activate" || p.state === "install_ios" ? <BellRing aria-hidden size={22} strokeWidth={2.5} /> : null}
          {TITLE[p.state]}
        </h2>
        {p.dismissible ? (
          <button
            type="button"
            onClick={p.onClose}
            className="-mr-3 -mt-3 grid min-h-[52px] min-w-[52px] place-items-center rounded-[var(--radius-control)] focus-visible:outline-3 focus-visible:outline-poste"
          >
            <X aria-hidden size={20} strokeWidth={2.5} />
            <span className="sr-only">Cerrar</span>
          </button>
        ) : null}
      </div>
      <Body {...p} />
      {p.message ? (
        <p role="status" className="font-bold">
          {p.message}
        </p>
      ) : null}
    </Plate>
  );
}

const TITLE: Record<Exclude<PushSetupState, "off">, string> = {
  can_activate: "Avisos en el celular",
  active: "Avisos activados en este celular",
  install_ios: "Avisos en iPhone",
  denied: "Los avisos están bloqueados",
  unsupported: "Avisos",
};

function Body(p: ViewProps) {
  switch (p.state) {
    case "can_activate":
      return (
        <>
          <p>{WHY[p.audience]}</p>
          <Button variant="esmalte" className="self-start" disabled={p.busy} onClick={p.onActivate}>
            <BellRing aria-hidden size={20} strokeWidth={2.5} /> Activar avisos
          </Button>
        </>
      );
    case "active":
      return (
        <div className="flex flex-wrap gap-2">
          <Button variant="secundario" disabled={p.busy} onClick={p.onTest}>
            Probar aviso
          </Button>
          <Button variant="texto" disabled={p.busy} onClick={p.onDisable}>
            Desactivar
          </Button>
        </div>
      );
    case "install_ios":
      return (
        <>
          <p>En iPhone los avisos solo llegan con la app instalada. Es gratis y tarda un minuto:</p>
          <ol className="flex flex-col gap-2">
            <li className="inline-flex items-center gap-2">
              <Share aria-hidden size={20} strokeWidth={2.5} /> 1. Tocá Compartir, abajo en Safari.
            </li>
            <li className="inline-flex items-center gap-2">
              <SquarePlus aria-hidden size={20} strokeWidth={2.5} /> 2. Elegí &quot;Agregar a inicio&quot;.
            </li>
            <li className="inline-flex items-center gap-2">
              <BellRing aria-hidden size={20} strokeWidth={2.5} /> 3. Abrí El Colo desde el ícono y activá los avisos acá.
            </li>
          </ol>
        </>
      );
    case "denied":
      return (
        <>
          <p>Igual vas a ver todos los avisos en Avisos (la campana de arriba). Para recibirlos en el celular, habilitá las notificaciones.</p>
          <details className="group">
            <summary className="inline-flex min-h-[52px] cursor-pointer list-none items-center gap-2 font-bold [&::-webkit-details-marker]:hidden">
              Cómo habilitarlos
              <ChevronDown aria-hidden size={20} strokeWidth={2.5} className="group-open:rotate-180" />
            </summary>
            <ul className="flex list-disc flex-col gap-1 pb-1 pl-5">
              <li>Android (Chrome): tocá el candado junto a la dirección, Permisos, Notificaciones y Permitir.</li>
              <li>iPhone: Ajustes, Notificaciones, El Colo y Permitir notificaciones.</li>
            </ul>
          </details>
        </>
      );
    default:
      return <p>Este navegador no puede recibir avisos; los vas a ver acá, en Avisos (la campana de arriba).</p>;
  }
}

function environment(subscribed: boolean, keysConfigured: boolean) {
  const ua = navigator.userAgent;
  const isIos = /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
  return {
    hasServiceWorker: "serviceWorker" in navigator,
    hasPushManager: "PushManager" in window,
    isIos,
    standalone,
    permission: "Notification" in window ? Notification.permission : ("default" as const),
    subscribed,
    keysConfigured,
  };
}

/**
 * Tarjeta "Avisos" (spec 006, RF-2 a RF-11). `publicKey`: la clave VAPID que manda el servidor (null: sin push,
 * caso 18). Con el permiso dado, guarda la suscripción cada vez que se muestra (RF-12 y cambios del servicio).
 */
export function AvisosCard({ publicKey, audience, dismissible = false }: { publicKey: string | null; audience: NoticeAudience; dismissible?: boolean }) {
  const [state, setState] = useState<PushSetupState | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      if (dismissible && Number(localStorage.getItem(CLOSED_KEY) ?? 0) > Date.now()) return;
      const sub = publicKey ? await currentSubscription().catch(() => null) : null;
      if (sub) saveSubscriptionAction(sub.toJSON()).catch(() => undefined);
      if (alive) setState(pushSetupState(environment(sub !== null, publicKey !== null)));
    })();
    return () => {
      alive = false;
    };
  }, [publicKey, dismissible]);

  // En Inicio y en la agenda solo se ofrece activar (RF-5); el resto se ve en Mi perfil.
  if (!state || (dismissible && (state === "active" || state === "unsupported"))) return null;

  async function activate() {
    if (!publicKey) return;
    setBusy(true);
    setMessage(null);
    try {
      // RF-4: el permiso se pide recién acá, con el toque.
      const permission = await Notification.requestPermission();
      if (permission !== "granted") return setState(permission === "denied" ? "denied" : "can_activate");
      const reg = (await navigator.serviceWorker.getRegistration(SW_URL)) ?? (await navigator.serviceWorker.register(SW_URL, { scope: "/", updateViaCache: "none" }));
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
      if (!(await saveSubscriptionAction(sub.toJSON()))) throw new Error("save");
      setState("active");
    } catch {
      setMessage("No se pudieron activar los avisos. Probá de nuevo en un rato.");
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    const ok = await sendTestAction().catch(() => false);
    setMessage(ok ? "Te mandamos un aviso de prueba. Si no llega en un minuto, revisá las notificaciones del celular." : "No se pudo mandar el aviso de prueba.");
    setBusy(false);
  }

  async function disable() {
    setBusy(true);
    setMessage(null);
    const sub = await currentSubscription().catch(() => null);
    if (sub) {
      await sub.unsubscribe().catch(() => false);
      await removeSubscriptionAction(sub.endpoint).catch(() => undefined);
    }
    setState("can_activate");
    setMessage("Desactivaste los avisos en este celular. Igual los vas a ver en Avisos.");
    setBusy(false);
  }

  function close() {
    localStorage.setItem(CLOSED_KEY, String(Date.now() + CLOSED_MS));
    setState(null);
  }

  return (
    <AvisosCardView
      state={state}
      audience={audience}
      busy={busy}
      message={message}
      dismissible={dismissible}
      onActivate={activate}
      onTest={test}
      onDisable={disable}
      onClose={close}
    />
  );
}
