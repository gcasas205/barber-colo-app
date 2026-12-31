import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConfirmBox, StatusChip } from "./ConfirmBox";
import { hasConfirmAction } from "./confirm-view";

const ms = (hhmm: string) => new Date(`2026-11-26T${hhmm}:00-03:00`).getTime();
const render = (p: Partial<Parameters<typeof ConfirmBox>[0]>) =>
  renderToStaticMarkup(<ConfirmBox confirm={null} lateSent={false} pending={false} onConfirm={() => {}} {...p} />);

// Spec 007, T6: la confirmación en la tarjeta del turno (/turnos y /t), en cada estado de `confirmView`.
describe("ConfirmBox (RF-11 a RF-13, RF-30, RF-31)", () => {
  it("antes de la ventana: a qué hora se le va a pedir, sin botón (RF-12)", () => {
    const html = render({ confirm: { kind: "too_early", at: ms("15:00") } });
    expect(html).toContain("Te pedimos que lo confirmes a las 15:00.");
    expect(html).not.toContain("<button");
  });

  it("ventana abierta: Confirmar (botón principal) y hasta qué hora", () => {
    const html = render({ confirm: { kind: "open", until: ms("15:30") } });
    expect(html).toMatch(/<button[^>]*bg-poste[^>]*>Confirmar<\/button>/);
    expect(html).toContain("Tenés hasta las 15:30.");
  });

  it("tarde: Colo decide y 'Voy igual' (botón claro sobre el esmalte); después de avisar, solo el texto", () => {
    const html = render({ confirm: { kind: "late" } });
    expect(html).toContain("No se confirmó a tiempo: Colo decide si lo mantiene.");
    expect(html).toMatch(/<button[^>]*bg-sobre-esmalte[^>]*>Voy igual<\/button>/);
    const sent = render({ confirm: { kind: "late" }, lateSent: true });
    expect(sent).toContain("Le avisamos a Colo que vas igual.");
    expect(sent).not.toContain("<button");
  });

  it("confirmado o liberado: nada que hacer", () => {
    expect(render({ confirm: { kind: "confirmed" } })).toBe("");
    expect(render({ confirm: null })).toBe("");
  });

  it("mientras confirma, el botón dice 'Confirmando…' y queda desactivado; muestra el error", () => {
    const html = render({ confirm: { kind: "open", until: ms("15:30") }, pending: true, error: "El turno cambió." });
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Confirmando…<\/button>/);
    expect(html).toContain("El turno cambió.");
  });
});

describe("StatusChip (I-04: ícono y palabra)", () => {
  it.each([
    ["reserved", "Reservado"],
    ["confirmed", "Confirmado"],
    ["unconfirmed", "Sin confirmar"],
    ["released", "Liberado"],
    ["cancelled", "Cancelado"],
  ] as const)("%s → %s", (status, label) => {
    const html = renderToStaticMarkup(<StatusChip status={status} />);
    expect(html).toContain(label);
    expect(html).toContain("<svg");
  });
});

describe("hasConfirmAction (pulido C5)", () => {
  it("hay una acción llena solo con «Confirmar» (ventana abierta) o con «Voy igual» sin enviar", () => {
    expect(hasConfirmAction({ kind: "open", until: ms("15:30") }, false)).toBe(true);
    expect(hasConfirmAction({ kind: "late" }, false)).toBe(true);
    expect(hasConfirmAction({ kind: "late" }, true)).toBe(false);
    expect(hasConfirmAction({ kind: "too_early", at: ms("15:00") }, false)).toBe(false);
    expect(hasConfirmAction({ kind: "confirmed" }, false)).toBe(false);
    expect(hasConfirmAction(null, false)).toBe(false);
  });

  it("los botones de la chapa de esmalte llevan el foco claro, no el rojo poste (2,12:1 sobre el esmalte)", () => {
    const open = render({ confirm: { kind: "open", until: ms("15:30") } });
    expect(open).toMatch(/<button[^>]*foco-esmalte[^>]*>Confirmar<\/button>/);
    expect(render({ confirm: { kind: "late" } })).toMatch(/<button[^>]*foco-esmalte[^>]*>Voy igual<\/button>/);
  });
});
