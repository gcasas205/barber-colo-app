import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { localDate } from "@/shared/kernel";
import { avisoOfNotice, avisoOfPending, avisosOfNewDays } from "./avisos";
import { AvisosBell, AvisosPanel } from "./AvisosBell";

vi.mock("./avisos-actions", () => ({ loadAvisosAction: vi.fn(), dismissAvisoAction: vi.fn() }));

const noop = () => {};
const colo = avisoOfNotice({
  eventId: "e1",
  kind: "cancelled",
  serviceName: "Corte",
  fromStart: new Date("2026-11-26T16:00:00-03:00").getTime(),
  toStart: null,
  reason: "Me enfermé",
  customerName: "Tomi",
  isSelf: false,
});
const panel = (avisos: Parameters<typeof AvisosPanel>[0]["avisos"], state: "loading" | "ready" | "failed" = "ready") =>
  renderToStaticMarkup(<AvisosPanel id="t" avisos={avisos} state={state} onDismiss={noop} onClose={noop} onRetry={noop} />);

describe("la campanita del encabezado (pedido del 2026-12-25)", () => {
  it("cerrada: un botón con su nombre, sin contador mientras no hay avisos, y sin ventana", () => {
    const html = renderToStaticMarkup(<AvisosBell />);
    expect(html).toContain('aria-label="Avisos"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain("bg-poste");
  });

  it("el botón mide 52 px y su foco es claro: el anillo rojo sobre el azul del encabezado no se ve (2,1:1)", () => {
    const html = renderToStaticMarkup(<AvisosBell />);
    expect(html).toContain("h-[52px] w-[52px]");
    expect(html).toContain("focus-visible:outline-sobre-esmalte");
    expect(html).not.toContain("focus-visible:outline-poste");
  });
});

describe("la ventana de avisos", () => {
  it("buscando, sin avisos y con error: cada estado dice lo suyo, y el error deja reintentar", () => {
    expect(panel([], "loading")).toContain("Buscando avisos…");
    expect(panel([])).toContain("No tenés avisos nuevos.");
    const failed = panel([], "failed");
    expect(failed).toContain("No pudimos traer los avisos.");
    expect(failed).toContain("Probar de nuevo");
    expect(failed).toContain('role="alert"');
  });

  it("el título la nombra y se puede cerrar con un botón de 52 px", () => {
    const html = panel([]);
    expect(html).toContain('<h2 id="t"');
    expect(html).toContain("Avisos");
    expect(html).toContain('aria-label="Cerrar los avisos"');
  });

  it("el aviso de Colo al cliente: qué pasó, el motivo y 'Entendido'; no lleva a ningún lado", () => {
    const html = panel([colo]);
    expect(html).toContain("Colo canceló el turno de Tomi de Corte del jueves 26 de noviembre a las 16:00.");
    expect(html).toContain("Motivo: Me enfermé");
    expect(html).toContain("Entendido");
    expect(html).not.toContain(">Ver<");
  });

  it("para Colo, la vinculación por aprobar y los turnos nuevos solo se ven (llevan a donde se resuelven); ninguno se descarta", () => {
    const html = panel([avisoOfPending({ id: "l1", manualName: "Juan Gómez" }), ...avisosOfNewDays([{ date: localDate("2026-11-28"), count: 3 }])]);
    expect(html).toContain("Una cuenta se registró con el celular de Juan Gómez.");
    expect(html).toContain("Falta que decidas si es la misma persona.");
    expect(html).toContain('href="/colo/clientes"');
    expect(html).toContain("Sáb 28: 3 turnos nuevos");
    expect(html).toContain('href="/colo?dia=2026-11-28"');
    expect(html).not.toContain("Entendido");
    expect(html.match(/>Ver</g)).toHaveLength(2);
  });

  it("cada aviso tiene ícono y palabras (no solo color) y no hay rojo: es solo del contador", () => {
    const html = panel([colo, ...avisosOfNewDays([{ date: localDate("2026-11-28"), count: 1 }])]);
    expect(html.match(/<svg[^>]*aria-hidden="true"/g)!.length).toBeGreaterThanOrEqual(3);
    expect(html).not.toContain("bg-poste");
  });
});
