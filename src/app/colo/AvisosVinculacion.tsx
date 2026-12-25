"use client";

import { Link2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Plate } from "@/ui/Plate";
import { markLinkNoticesSeenAction } from "./actions";
import type { NoticeView } from "./clientes-types";
import { UnlinkControl } from "./Vinculos";

/**
 * Spec 005, T9 (RF-18): "Juan creó su cuenta y quedó vinculado". Se muestran al abrir Clientes y se dan por vistos:
 * la próxima vez ya no están, pero "Desvincular" sigue en la tarjeta de la cuenta.
 */
export function AvisosVinculacion({ notices, onChanged }: { notices: NoticeView[]; onChanged: () => void }) {
  const [hidden, setHidden] = useState<string[]>([]);
  const ids = notices.map((n) => n.id).join(",");

  useEffect(() => {
    if (ids) void markLinkNoticesSeenAction(ids.split(","));
  }, [ids]);

  const visible = notices.filter((n) => !hidden.includes(n.id));
  if (visible.length === 0) return null;
  return (
    <section aria-label="Cuentas que se vincularon solas" className="flex flex-col gap-3">
      {visible.map((n) => (
        <Plate key={n.id} className="flex flex-col gap-3 p-4 shadow-[inset_0_0_0_2px_var(--espera)]" role="status">
          <p className="inline-flex items-start gap-2">
            <Link2 aria-hidden size={20} strokeWidth={2.5} className="mt-0.5 shrink-0" />
            <span>
              <strong>{n.manualName}</strong> creó su cuenta y quedó vinculado. Sus turnos pasaron a la cuenta de <strong>{n.targetName}</strong>.
            </span>
          </p>
          <UnlinkControl
            manualId={n.manualId}
            name={n.manualName}
            onDone={() => {
              setHidden((h) => [...h, n.id]);
              onChanged();
            }}
          />
        </Plate>
      ))}
    </section>
  );
}
