import { afterEach, describe, expect, it, vi } from "vitest";
import { localDate } from "@/shared/kernel";
import type { NoticeView } from "../turnos/notice-view";
import { AVISOS_EVENT, avisoOfNotice, avisoOfPending, avisosOfNewDays, badgeLabel, badgeText, popoverPosition, refreshAvisos } from "./avisos";

const notice: NoticeView = {
  eventId: "e1",
  kind: "cancelled",
  serviceName: "Corte",
  fromStart: new Date("2026-11-26T16:00:00-03:00").getTime(),
  toStart: null,
  reason: "Me enfermé",
  customerName: "Tomi",
  isSelf: false,
};

describe("avisos de la campanita (spec 005, pedido del 2026-12-25)", () => {
  it("el aviso de Colo al cliente: mismo texto que en Inicio, con el motivo, y se cierra con 'Entendido'", () => {
    expect(avisoOfNotice(notice)).toEqual({
      id: "turno-e1",
      icon: "cancelled",
      title: "Colo canceló el turno de Tomi de Corte del jueves 26 de noviembre a las 16:00.",
      detail: "Motivo: Me enfermé",
      dismiss: { eventId: "e1" },
      href: null,
    });
    expect(avisoOfNotice({ ...notice, kind: "rescheduled", toStart: notice.fromStart + 3_600_000 }).icon).toBe("moved");
  });

  it("una cuenta que se registró con el celular de un cliente: Colo tiene que decidir; no se descarta y lleva a Clientes", () => {
    expect(avisoOfPending({ id: "l1", manualName: "Juan Gómez" })).toEqual({
      id: "vinculacion-l1",
      icon: "linked",
      title: "Una cuenta se registró con el celular de Juan Gómez.",
      detail: "Falta que decidas si es la misma persona.",
      dismiss: null,
      href: "/colo/clientes",
    });
  });

  it("turnos nuevos: uno por día, con la cantidad, y lleva a ese día; no se descartan (se van al ver el día)", () => {
    const items = avisosOfNewDays([
      { date: localDate("2026-11-26"), count: 1 },
      { date: localDate("2026-11-28"), count: 3 },
    ]);
    expect(items.map((i) => [i.title, i.href, i.dismiss])).toEqual([
      ["Jue 26: 1 turno nuevo", "/colo?dia=2026-11-26", null],
      ["Sáb 28: 3 turnos nuevos", "/colo?dia=2026-11-28", null],
    ]);
    expect(items.every((i) => i.icon === "new" && i.detail === null)).toBe(true);
  });

  it("el contador: con palabras para el lector de pantalla y sin pasar de 9+", () => {
    expect(badgeLabel(0)).toBe("Avisos");
    expect(badgeLabel(1)).toBe("Avisos, 1 sin leer");
    expect(badgeLabel(4)).toBe("Avisos, 4 sin leer");
    expect(badgeText(3)).toBe("3");
    expect(badgeText(9)).toBe("9");
    expect(badgeText(10)).toBe("9+");
  });
});

describe("dónde se abre la ventana", () => {
  const view = (width: number) => ({ width });
  it("debajo del botón, con su borde derecho alineado al del botón", () => {
    expect(popoverPosition({ bottom: 64, right: 1000 }, view(1400))).toEqual({ top: 72, left: 616, width: 384 });
  });

  it("en un celular angosto ocupa el ancho con 16 px de margen", () => {
    expect(popoverPosition({ bottom: 64, right: 300 }, view(360))).toEqual({ top: 72, left: 16, width: 328 });
  });

  it("nunca se sale de la pantalla por la derecha", () => {
    expect(popoverPosition({ bottom: 64, right: 1400 }, view(1400))).toEqual({ top: 72, left: 1000, width: 384 });
    expect(popoverPosition({ bottom: 64, right: 500 }, view(360))).toEqual({ top: 72, left: 16, width: 328 });
  });

  it("nunca se sale de la pantalla por la izquierda", () => {
    expect(popoverPosition({ bottom: 64, right: 200 }, view(800))).toEqual({ top: 72, left: 16, width: 384 });
  });
});

describe("avisarle a la campanita que se actualice", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("manda el evento por la ventana", () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal("window", { dispatchEvent });
    refreshAvisos();
    expect(dispatchEvent).toHaveBeenCalledTimes(1);
    expect((dispatchEvent.mock.calls[0]![0] as Event).type).toBe(AVISOS_EVENT);
  });

  it("en el servidor (sin ventana) no hace nada", () => {
    expect(() => refreshAvisos()).not.toThrow();
  });
});
