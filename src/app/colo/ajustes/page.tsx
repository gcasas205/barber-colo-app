import type { Metadata } from "next";
import { connection } from "next/server";
import { listAllServices, listBenefits } from "@/modules/pricing";
import { getScheduleSettings } from "@/modules/schedule";
import { getActor } from "@/server/auth/actor";
import { getNoticeSettings } from "@/modules/appointments";
import { benefitsAdminDeps, noticeSettingsDeps, scheduleAdminDeps, serviceAdminDeps } from "@/server/settings";
import { localDateOf } from "@/shared/kernel";
import { DemoBanner } from "../../_sesion/DemoBanner";
import { NoAccess } from "../../_sesion/NoAccess";
import { AppFrame } from "../../_sesion/AppFrame";
import { BenefitsSection } from "./BenefitsSection";
import { BlocksSection } from "./BlocksSection";
import { ColoSignOut } from "../ColoNav";
import { BookingSection } from "./BookingSection";
import { HoursSection } from "./HoursSection";
import { NoticesSection } from "./NoticesSection";
import { SectionAnchors } from "./SectionAnchors";
import { ServicesSection } from "./ServicesSection";

/** Como /colo: ruta bloqueante, sin <Suspense>, con la CSP con nonce (spec 002, RNF-4). */
export const instant = false;

export const metadata: Metadata = { title: "Ajustes · El Colo", robots: { index: false } };

export default async function SettingsPage() {
  await connection();
  const actor = await getActor();
  if (actor.kind !== "barber") return <NoAccess actor={actor} />; // RF-2

  const now = new Date();
  const [schedule, services, notices, benefits] = await Promise.all([
    getScheduleSettings(scheduleAdminDeps(), actor, now),
    listAllServices(serviceAdminDeps(), actor),
    getNoticeSettings(noticeSettingsDeps(), actor),
    listBenefits(benefitsAdminDeps(), actor),
  ]);
  if (!schedule.ok || !services.ok || !notices.ok || !benefits.ok) return <NoAccess actor={actor} />;
  const s = schedule.value;

  return (
    <AppFrame area="colo" current="/colo/ajustes" banner={actor.demo ? <DemoBanner /> : null}>
      <div className="flex flex-col gap-3">
        <h1 className="text-[28px] font-bold leading-tight">Ajustes</h1>
        <p className="text-tinta-suave">Lo que guardes se ve en la página de horarios la próxima vez que alguien la abra.</p>
        <SectionAnchors />
      </div>

      <section id="horarios" aria-labelledby="titulo-horarios" className="flex scroll-mt-6 flex-col gap-3">
        <h2 id="titulo-horarios" className="text-[20px] font-bold">
          Horarios
        </h2>
        <HoursSection ranges={s.ranges} step={s.config.stepMinutes} />
      </section>

      <section id="bloqueos" aria-labelledby="titulo-bloqueos" className="flex scroll-mt-6 flex-col gap-3">
        <h2 id="titulo-bloqueos" className="text-[20px] font-bold">
          Bloqueos
        </h2>
        <p className="text-tinta-suave">Feriados, vacaciones o un trámite: esos horarios dejan de ofrecerse.</p>
        <BlocksSection
          today={localDateOf(now)}
          blocks={s.blocks.map((b) => ({ id: b.id, start: b.start.toISOString(), end: b.end.toISOString(), notice: b.notice }))}
        />
      </section>

      <section id="servicios" aria-labelledby="titulo-servicios" className="flex scroll-mt-6 flex-col gap-3">
        <h2 id="titulo-servicios" className="text-[20px] font-bold">
          Servicios
        </h2>
        <p className="text-tinta-suave">Los cambios valen para las reservas nuevas.</p>
        <ServicesSection services={services.value} step={s.config.stepMinutes} />
      </section>

      <section id="beneficios" aria-labelledby="titulo-beneficios" className="flex scroll-mt-6 flex-col gap-3">
        <h2 id="titulo-beneficios" className="text-[20px] font-bold">
          Beneficios
        </h2>
        <p className="text-tinta-suave">Descuentos por fidelidad. Valen para los turnos que marques desde que guardás; lo ya cobrado no cambia.</p>
        <BenefitsSection rules={benefits.value} services={services.value} />
      </section>

      <section id="reservas" aria-labelledby="titulo-reservas" className="flex scroll-mt-6 flex-col gap-3">
        <h2 id="titulo-reservas" className="text-[20px] font-bold">
          Reservas y contacto
        </h2>
        <BookingSection minNoticeMinutes={s.config.minNoticeMinutes} maxAdvanceDays={s.config.maxAdvanceDays} whatsapp={s.contactWhatsapp} />
      </section>

      <section id="avisos" aria-labelledby="titulo-avisos" className="flex scroll-mt-6 flex-col gap-3">
        <h2 id="titulo-avisos" className="text-[20px] font-bold">
          Avisos
        </h2>
        <p className="text-tinta-suave">El pedido de confirmación sale siempre 1 hora antes del turno.</p>
        <NoticesSection reminderMinute={notices.value.reminderMinute} dailySummaryMinute={notices.value.dailySummaryMinute} />
      </section>

      <ColoSignOut />
    </AppFrame>
  );
}
