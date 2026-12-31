import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./attendance-actions", () => ({}));
const { OtherService, MarkActions } = await import("./AttendanceActions");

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
