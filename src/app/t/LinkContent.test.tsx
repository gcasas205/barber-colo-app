import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LinkContent, type LinkApi, type LinkState } from "./LinkContent";
import { SHOW_ACCOUNT_INVITE } from "../_sesion/flags";
import type { LinkTurno } from "./link-view";

const at = (hhmm: string, day = "17") => new Date(`2026-12-${day}T${hhmm}:00-03:00`).getTime();
const turno: LinkTurno = {
  firstName: "Juan",
  serviceName: "Corte",
  start: at("16:00"),
  end: at("16:30"),
  status: "reserved",
  priceCents: 1_800_000,
  canReschedule: true,
  changeIsLate: false,
  started: false,
  notice: null,
  confirm: null,
  lateConfirmed: false,
};
const api: LinkApi = { retry: vi.fn(), cancel: vi.fn(), reschedule: vi.fn(), confirm: vi.fn() };
const render = (state: LinkState) => renderToStaticMarkup(<LinkContent state={state} whatsapp="+5491138163491" api={api} />);
const open = (t: Partial<LinkTurno> = {}, message: string | null = null): LinkState => ({ kind: "open", open: { turno: { ...turno, ...t }, snapshot: null }, message });
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("página del enlace (spec 005)", () => {
  it("mientras busca el turno, lo dice (el token se lee en el dispositivo)", () => {
    expect(render({ kind: "loading" })).toMatch(/role="status"[\s\S]*Buscando tu turno…/);
  });

  it("RF-11: día, hora, servicio, precio, estado y el nombre de pila; nada más del cliente", () => {
    const t = text(render(open()));
    expect(t).toContain("Hola, Juan");
    expect(t).toContain("Jue 17 · 16:00");
    expect(t).toContain("Reservado");
    expect(t).toContain("Corte · 16:00 a 16:30");
    expect(t).toMatch(/\$\s?18\.000/);
    expect(t).not.toMatch(/\d{2} ?\d{4}-?\d{4}/); // ningún celular
  });

  it("el estado confirmado se muestra con su palabra", () => {
    expect(text(render(open({ status: "confirmed" })))).toContain("Confirmado");
  });

  it("RF-12: deja cambiar el horario y cancelar; RF-13: no ofrece confirmar (llega con la 006 y la 007)", () => {
    const html = render(open());
    expect(html).toMatch(/<button[^>]*>.*Cambiar horario<\/button>/);
    expect(html).toMatch(/<button[^>]*>Cancelar turno<\/button>/);
    expect(html).not.toMatch(/>\s*Confirmar/);
  });

  it("RF-12, caso 4: después de dos cambios no ofrece un tercero, pero sí cancelar", () => {
    const html = render(open({ canReschedule: false }));
    expect(html).not.toContain("Cambiar horario");
    expect(text(html)).toContain("Ya cambiaste este turno 2 veces. Si necesitás otro horario, cancelalo y escribile a Colo.");
    expect(html).toContain("Cancelar turno");
  });

  it("si el turno ya empezó, no se cambia ni se cancela desde acá", () => {
    const html = render(open({ started: true, canReschedule: false }));
    expect(html).not.toContain("Cambiar horario");
    expect(html).not.toContain("Cancelar turno");
    expect(text(html)).toContain("El turno ya empezó: no se puede cambiar desde acá. Escribile a Colo.");
  });

  it("RF-16: si Colo lo movió, lo dice con el motivo", () => {
    const t = text(render(open({ notice: { kind: "rescheduled", fromStart: at("15:00", "16"), toStart: at("16:00"), reason: "Tengo un turno médico" } })));
    expect(t).toContain("Colo pasó tu turno al jueves 17 de diciembre a las 16:00. Antes era el miércoles 16 de diciembre a las 15:00.");
    expect(t).toContain("Motivo: Tengo un turno médico");
  });

  it("RF-16 (cambio del 2026-12-02): si Colo lo canceló, muestra el turno cancelado con el motivo, sin poder cambiarlo", () => {
    const html = render(open({ status: "cancelled", canReschedule: false, notice: { kind: "cancelled", reason: "Me enfermé" } }));
    const t = text(html);
    expect(t).toContain("Colo canceló tu turno.");
    expect(t).toContain("Motivo: Me enfermé");
    expect(t).toContain("Cancelado");
    expect(t).toContain("Jue 17 · 16:00");
    expect(html).not.toContain("Cambiar horario");
    expect(html).not.toContain("Cancelar turno");
    expect(html).toContain("wa.me");
  });

  it("después de cambiarlo, el mensaje de listo", () => {
    expect(render(open({}, "Listo: tu turno pasó al jueves 17 de diciembre, 16:00."))).toMatch(/role="status"[^>]*>.*Listo: tu turno pasó/);
  });

  it("RF-14: no válido, sin ningún dato del turno, con el WhatsApp de Colo", () => {
    const html = render({ kind: "invalid" });
    expect(text(html)).toContain("Este enlace ya no es válido");
    expect(html).not.toContain("Corte");
    expect(html).not.toContain("Juan");
    expect(html).toContain("wa.me/5491138163491");
  });

  it("RF-12, caso 3: después de cancelar lo confirma (y si fue tarde, lo dice)", () => {
    expect(text(render({ kind: "cancelled", late: false }))).toContain("Cancelaste tu turno.");
    expect(text(render({ kind: "cancelled", late: true }))).toContain("Cancelaste tu turno. Quedó registrado como cancelación tarde.");
  });

  it("error de red: lo dice y deja probar de nuevo", () => {
    const html = render({ kind: "error" });
    expect(text(html)).toContain("No pudimos abrir tu turno");
    expect(html).toMatch(/<button[^>]*>Probar de nuevo<\/button>/);
  });

  it("RF-17 (spec 005) y RF-11 (spec 011): todas las pantallas invitan a crear la cuenta con Google, sin pasar por el ingreso de prueba", () => {
    const states: LinkState[] = [{ kind: "loading" }, { kind: "invalid" }, { kind: "error" }, { kind: "cancelled", late: false }, open()];
    for (const s of states) {
      const html = render(s);
      expect(text(html)).toContain("Creá tu cuenta con Google");
      expect(html).toMatch(/<a [^>]*href="\/auth\/google"[^>]*>\s*Creá tu cuenta con Google/);
      expect(html).not.toContain('href="/"');
    }
  });

  it("la invitación vuelve a estar a la vista (SHOW_ACCOUNT_INVITE, decisión del 2026-12-25): ya está el ingreso con Google", () => {
    expect(SHOW_ACCOUNT_INVITE).toBe(true);
  });

  it("ninguna pantalla usa el botón rojo para algo que no sea la acción principal (DESIGN.md)", () => {
    for (const s of [open(), { kind: "invalid" } as LinkState]) expect(render(s)).not.toContain("bg-poste");
  });
});

// Spec 007, T6: la confirmación en la página del enlace (RF-30, RF-31, caso 28).
describe("confirmación en el enlace (spec 007)", () => {
  it("RF-30: antes de la ventana dice a qué hora se pide; en la ventana, Confirmar", () => {
    expect(text(render(open({ confirm: { kind: "too_early", at: at("15:00") } })))).toContain("Te pedimos que lo confirmes a las 15:00.");
    const html = render(open({ confirm: { kind: "open", until: at("15:30") } }));
    expect(html).toMatch(/<button[^>]*>Confirmar<\/button>/);
    expect(text(html)).toContain("¿Confirmás el turno?");
  });

  it("RF-31: Sin confirmar, Colo decide y 'Voy igual'", () => {
    const t = text(render(open({ status: "unconfirmed", confirm: { kind: "late" } })));
    expect(t).toContain("Sin confirmar");
    expect(t).toContain("Colo decide si lo mantiene");
    expect(t).toContain("Voy igual");
  });

  it("caso 28: Liberado: el aviso y el estado, sin acciones", () => {
    const html = render(open({ status: "released", notice: { kind: "released" }, canReschedule: false }));
    expect(text(html)).toContain("Colo liberó este turno porque no se confirmó.");
    expect(text(html)).toContain("Liberado");
    expect(html).not.toContain("Cancelar turno");
    expect(html).not.toContain("Cambiar horario");
  });
});

describe("pulido de la página del enlace", () => {
  const change = (html: string) => html.match(/<button[^>]*>(?:(?!<\/button>).)*Cambiar horario<\/button>/)![0];

  it("el foco sobre la chapa de esmalte es el claro (foco-esmalte), en «Cambiar horario» y «Cancelar turno»", () => {
    const html = render(open());
    expect(change(html)).toContain("foco-esmalte");
    expect(html).toMatch(/<button[^>]*foco-esmalte[^>]*>Cancelar turno<\/button>/);
    expect(change(html)).not.toContain("outline-poste");
  });

  it("con «Confirmar» o «Voy igual» a la vista, «Cambiar horario» baja a texto (un solo botón lleno por chapa)", () => {
    const late = render(open({ status: "unconfirmed", confirm: { kind: "late" } }));
    expect(change(late)).toContain("underline");
    expect(change(late)).not.toContain("bg-sobre-esmalte");
    expect(change(render(open()))).toContain("bg-sobre-esmalte");
  });

  it("enlace inválido, error de red y turno cancelado llevan un ícono (no se confunden con una chapa cualquiera)", () => {
    const icon = /<h1[^>]*><svg[^>]*class="lucide [^"]*"[^>]*aria-hidden="true"/;
    for (const state of [{ kind: "invalid" }, { kind: "error" }, { kind: "cancelled", late: false }] as LinkState[]) {
      expect(render(state), state.kind).toMatch(icon);
    }
  });

  it("los mensajes de una sola salida ponen el WhatsApp de Colo como botón, y el error de red deja probar de nuevo", () => {
    expect(render({ kind: "invalid" })).toMatch(/<a[^>]*wa\.me[^>]*>/);
    expect(render({ kind: "error" })).toMatch(/<button[^>]*>Probar de nuevo<\/button>/);
  });

  it("pulido C6: el rango de horas va en cifras, como el día y el precio (sin mezclar ceros)", () => {
    expect(render(open())).toMatch(/<span class="cifra">16:00 a 16:30<\/span>/);
  });
});
