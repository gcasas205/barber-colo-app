import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./attendance-actions", () => ({}));
const { OtherService, MarkActions, afterAct, afterCorrection, correctPrompt } = await import("./AttendanceActions");

const at = (hhmm: string) => new Date(`2026-12-03T${hhmm}:00-03:00`).getTime();
const turn = { id: "a1", start: at("16:00"), status: "reserved", customer: { name: "Juan" } };

// Pulido D3 (Colo): un choque de horarios es un problema de lo que se está guardando: va en `alerta`, con ícono y palabra,
// no en ámbar (el ámbar es de los estados de turno: Sin confirmar, Por aprobar).
describe("asistencia con otro servicio: el choque es un error (D3)", () => {
  const overlaps = [{ start: at("16:30"), customerName: "Lucía Pérez" }];
  const render = (result: Parameters<typeof OtherService>[0]["result"]) =>
    renderToStaticMarkup(<OtherService save={() => {}} onClose={() => {}} pending={false} result={result} />);

  it("el aviso de superposición usa el panel de alerta, nombra la hora y el cliente y ofrece 'Marcar igual'", () => {
    const html = render({ ok: false, overlaps });
    expect(html).toContain('role="alert"');
    expect(html).toContain("bg-alerta-fondo");
    expect(html).not.toContain("espera");
    expect(html).toContain("Se superpone con el turno de las 16:30 (Lucía).");
    expect(html).toMatch(/<button[^>]*>Marcar igual<\/button>/);
  });

  it("sin choque no hay panel y el botón es 'Marcar Asistió'", () => {
    const html = render(null);
    expect(html).not.toContain('role="alert"');
    expect(html).toMatch(/<button[^>]*>Marcar Asistió<\/button>/);
  });
});

describe("Asistió y No vino", () => {
  it("el botón rojo es solo el de 'Ahora' y las tres opciones siguen (Asistió, No vino, otro servicio)", () => {
    const now = renderToStaticMarkup(<MarkActions t={turn} isNow onChanged={() => {}} />);
    const list = renderToStaticMarkup(<MarkActions t={turn} onChanged={() => {}} />);
    expect(now.match(/<button[^>]*bg-poste[^>]*>/g)).toHaveLength(1);
    expect(list.match(/<button[^>]*bg-poste[^>]*>/g)).toBeNull();
    for (const html of [now, list]) {
      expect(html).toContain("Asistió");
      expect(html).toContain("No vino");
      expect(html).toContain("Asistió con otro servicio");
    }
  });
});

// Spec 009, T7 (RF-25): el aviso "Cobrar $ X" nace de lo que devuelve la acción, antes de que la agenda se vuelva a pedir.
describe("afterAct: el resultado de marcar o corregir (RF-25)", () => {
  const settlement = { turnoId: "a1", serviceName: "Corte", baseCents: 1_800_000, discountCents: 180_000, finalCents: 1_620_000, discounts: [] };

  it("un resultado con cobro avisa PRIMERO el cobro y después actualiza la agenda (si no, el aviso llegaría con el turno ya movido de pestaña)", () => {
    const calls: string[] = [];
    afterAct({ ok: true, settlement }, () => calls.push("agenda"), (s) => calls.push(`cobro:${s.finalCents}`));
    expect(calls).toEqual(["cobro:1620000", "agenda"]);
  });

  it("sin cobro (No vino, o una acción de aprobación) solo actualiza la agenda; sin quien escuche, también", () => {
    const calls: string[] = [];
    afterAct({ ok: true }, () => calls.push("agenda"), () => calls.push("cobro"));
    expect(calls).toEqual(["agenda"]);
    expect(() => afterAct({ ok: true, settlement }, () => calls.push("agenda2"))).not.toThrow();
    expect(calls).toEqual(["agenda", "agenda2"]);
  });

  it("un error no avisa ni actualiza nada y se devuelve para mostrarlo", () => {
    const calls: string[] = [];
    const failed = { ok: false as const, error: "Este turno ya no se puede marcar." };
    expect(afterAct(failed, () => calls.push("agenda"), () => calls.push("cobro"))).toBe(false);
    expect(calls).toEqual([]);
    expect(afterAct({ ok: true }, () => {})).toBe(true);
  });
});

describe("afterCorrection: corregir a Faltó borra el cobro (RF-25)", () => {
  it("a Faltó avisa qué turno se anuló y después actualiza la agenda; a Asistió no anula nada", () => {
    const calls: string[] = [];
    afterCorrection("no_show", "a1", () => calls.push("agenda"), (id) => calls.push(`anulado:${id}`));
    expect(calls).toEqual(["anulado:a1", "agenda"]);
    const other: string[] = [];
    afterCorrection("attended", "a1", () => other.push("agenda"), (id) => other.push(`anulado:${id}`));
    expect(other).toEqual(["agenda"]);
    expect(() => afterCorrection("no_show", "a1", () => other.push("agenda2"))).not.toThrow();
  });
});

describe("textos de la corrección (RF-25)", () => {
  it("ya no dicen 'se cobra el servicio del turno': hablan de los descuentos que correspondan", () => {
    expect(correctPrompt("no_show")).toBe("¿No vino? Se borran el cobro y los descuentos, y se le avisa la falta.");
    expect(correctPrompt("attended")).toBe("¿Vino? Se calcula el cobro con los descuentos que correspondan.");
  });
});
