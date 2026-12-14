import { MessageCircle } from "lucide-react";
import { buttonClass } from "@/ui/Button";
import type { ShareView } from "./manual-types";

/**
 * Spec 005, RF-8 a RF-10: el mensaje que le va a llegar al cliente (Colo lo ve antes) y el botón que abre
 * WhatsApp con el celular y el texto ya cargados. `primary`: es la acción principal de la pantalla (rojo poste).
 */
export function SharePanel({ share, primary = false, label = "Enviar por WhatsApp" }: { share: ShareView; primary?: boolean; label?: string }) {
  return (
    <div className="flex flex-col gap-3">
      <blockquote className="whitespace-pre-line break-words rounded-[var(--radius-control)] bg-porcelana px-4 py-3 text-[15px] shadow-[inset_0_0_0_2px_var(--linea)]">
        {share.text}
      </blockquote>
      {share.href ? (
        <a href={share.href} target="_blank" rel="noopener noreferrer" className={buttonClass(primary ? "principal" : "esmalte", "self-start")}>
          <MessageCircle aria-hidden size={20} strokeWidth={2.5} /> {label}
        </a>
      ) : (
        <p className="font-bold text-tinta-suave">No tiene celular cargado: el mensaje queda acá para mandarlo por otro lado.</p>
      )}
    </div>
  );
}
