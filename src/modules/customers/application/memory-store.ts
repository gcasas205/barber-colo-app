import type { DemoKind } from "@/modules/identity";
import type { CustomerMatch, CustomerRow, CustomersStore, CustomersTx, Linking, ListCursor } from "./ports";
import { PhoneConflictError } from "./ports";
import { accumulatesVisits } from "../domain/loyalty";

/** Implementación en memoria para los tests de los casos de uso. Imita las reglas de la base. */
export function memoryStore() {
  const customers = new Map<string, CustomerRow & { linkedTo: string | null; anonymized?: boolean; registeredBy?: "self" | "barber"; email?: string | null }>();
  const devices = new Map<string, string>();
  const demo = new Map<string, { kind: DemoKind; customerId: string | null }>();
  const attempts: { ipHash: string; at: Date }[] = [];
  const phoneChanges: { customerId: string; oldPhone: string | null; newPhone: string; changedBy: string }[] = [];
  const upcoming = new Set<string>(); // ids con turno futuro (lo arma el test)
  /** Spec 005: turnos (solo lo que mira Clientes) y vinculaciones. */
  const appts = new Map<string, { customerId: string; active: boolean; end: Date; link: string | null }>();
  const linkings: (Omit<Linking, "pending"> & { at: Date; by: "system" | "barber"; closedAt: Date | null; approvedAt: Date | null })[] = [];
  let seq = 0;
  let clock = Date.parse("2026-11-21T12:00:00Z");
  const nextId = () => `c${++seq}`;

  const active = () => [...customers.values()].filter((c) => !c.linkedTo && !c.anonymized);
  /** Como la base: sin tildes ni mayúsculas. */
  const key = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const holderOf = (c: CustomerRow) => (c.role === "dependent" ? active().find((h) => h.role === "holder" && h.accountUserId === c.accountUserId) ?? null : null);
  const toMatch = (c: CustomerRow): CustomerMatch => {
    const holder = holderOf(c);
    return { id: c.id, kind: c.role, name: c.fullName, nickname: c.nickname, phone: holder ? holder.phone : c.phone, holderName: holder?.fullName ?? null };
  };
  const tx: CustomersTx = {
    lockPhoneOwner: async (phone) => active().find((c) => c.phone === phone) ?? null,
    getCustomer: async (id) => customers.get(id) ?? null,
    updateProfile: async (id, p) => {
      if (active().some((c) => c.id !== id && c.phone === p.phone)) throw new PhoneConflictError();
      Object.assign(customers.get(id)!, { fullName: p.fullName, phone: p.phone, birthday: p.birthday });
    },
    linkGuest: async (guestId, holderId) => void (customers.get(guestId)!.linkedTo = holderId),
    recordPhoneChange: async (c) => void phoneChanges.push(c),
    countGuestAttempts: async (ipHash, since) => attempts.filter((a) => a.ipHash === ipHash && a.at >= since).length,
    recordGuestAttempt: async (ipHash, at) => void attempts.push({ ipHash, at }),
    createGuest: async ({ fullName, phone }) => {
      if (active().some((c) => c.phone === phone)) throw new PhoneConflictError();
      const id = nextId();
      customers.set(id, { id, role: "guest", accountUserId: null, fullName, phone, birthday: null, nickname: null, isDemo: false, createdAt: new Date(clock++), linkedTo: null });
      return id;
    },
    addGuestDevice: async (authUserId, customerId) => void devices.set(authUserId, customerId),
    findDemoAccount: async (authUserId) => demo.get(authUserId) ?? null,
    saveDemoAccount: async (authUserId, kind, customerId) => void demo.set(authUserId, { kind, customerId }),
    createDemoHolder: async (authUserId, fullName) => {
      const id = nextId();
      customers.set(id, { id, role: "holder", accountUserId: authUserId, fullName, phone: null, birthday: null, nickname: null, isDemo: true, createdAt: new Date(clock++), linkedTo: null });
      return id;
    },
    registerAccount: async (authUserId, { fullName, email }) => {
      // Como el índice único del titular: uno por cuenta (sin esperas: el test lo corre sin cola).
      const existing = [...customers.values()].find((c) => c.role === "holder" && c.accountUserId === authUserId);
      if (existing) return existing;
      const id = nextId();
      const created = { id, role: "holder" as const, accountUserId: authUserId, fullName, phone: null, birthday: null, nickname: null, isDemo: false, createdAt: new Date(clock++), linkedTo: null, email };
      customers.set(id, created);
      return created;
    },
    listCustomers: async (limit, after: ListCursor | null) =>
      active()
        .filter((c) => c.role !== "dependent")
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (b.id < a.id ? -1 : 1))
        .filter((c) => !after || c.createdAt < after.createdAt || (c.createdAt.getTime() === after.createdAt.getTime() && c.id < after.id))
        .slice(0, limit),
    setNickname: async (id, nickname) => {
      const c = customers.get(id);
      if (!c) return false;
      c.nickname = nickname;
      return true;
    },
    lockHolder: async (account) => active().find((c) => c.role === "holder" && c.accountUserId === account) ?? null,
    listDependents: async (account) => active().filter((c) => c.role === "dependent" && c.accountUserId === account),
    createDependent: async (d) => {
      const id = nextId();
      customers.set(id, { id, role: "dependent", accountUserId: d.accountUserId, fullName: d.fullName, phone: null, birthday: d.birthday, nickname: null, isDemo: d.isDemo, createdAt: new Date(clock++), linkedTo: null });
      return id;
    },
    updateDependent: async (id, d) => void Object.assign(customers.get(id)!, { fullName: d.fullName, birthday: d.birthday }),
    lockDependent: async (account, id) => active().find((c) => c.id === id && c.role === "dependent" && c.accountUserId === account) ?? null,
    hasUpcomingAppointment: async (id) => upcoming.has(id),
    searchCustomers: async (q, limit) =>
      active()
        .map(toMatch)
        .filter((c) => !q.accountsOnly || c.kind !== "guest")
        .filter((c) => (q.name ? key(c.name).includes(q.name) : (c.phone ?? "").includes(q.digits ?? "\u0000")))
        .slice(0, limit),
    createManualCustomer: async ({ fullName, phone, isDemo }) => {
      if (active().some((c) => c.phone === phone)) throw new PhoneConflictError();
      const id = nextId();
      customers.set(id, { id, role: "guest", accountUserId: null, fullName, phone, birthday: null, nickname: null, isDemo, createdAt: new Date(clock++), linkedTo: null, registeredBy: "barber" });
      return id;
    },
    loyaltyProfiles: async (ids) =>
      [...new Set(ids)].flatMap((id) => {
        const c = customers.get(id);
        return c ? [{ customerId: c.id, earns: accumulatesVisits({ role: c.role, registeredBy: c.registeredBy ?? "self" }), birthday: c.birthday }] : [];
      }),
    birthdayCandidates: async (pairs) =>
      active().flatMap((c) =>
        c.role !== "guest" && c.birthday && pairs.some((p) => p.day === c.birthday!.day && p.month === c.birthday!.month)
          ? [{ customerId: c.id, fullName: c.fullName, birthday: c.birthday }]
          : [],
      ),
    lockCustomers: async (ids) => [...ids].sort().flatMap((id) => (customers.has(id) && !customers.get(id)!.anonymized ? [customers.get(id)!] : [])),
    moveAppointments: async (from, to) => {
      const moved = [...appts].filter(([, a]) => a.customerId === from).map(([id]) => id);
      for (const id of moved) Object.assign(appts.get(id)!, { customerId: to, link: null });
      return moved;
    },
    moveAppointmentsBack: async (ids, from, to) => {
      for (const id of ids) if (appts.get(id)?.customerId === from) appts.get(id)!.customerId = to;
    },
    reissueLinks: async (customerId, now, newLink) => {
      for (const [id, a] of appts) if (a.customerId === customerId && a.active && a.end > now) a.link = Buffer.from(newLink(id).hash).toString("hex");
    },
    unlinkCustomer: async (id) => {
      const c = customers.get(id)!;
      if (active().some((o) => o.id !== id && o.phone && o.phone === c.phone)) throw new PhoneConflictError();
      c.linkedTo = null;
    },
    recordLinking: async (l) =>
      void linkings.push({ id: `l${linkings.length + 1}`, manualId: l.manualId, targetId: l.targetId, movedAppointmentIds: l.movedAppointmentIds, at: l.at, by: l.by, closedAt: null, approvedAt: l.approved ? l.at : null }),
    openLinkingOf: async (manualId) => {
      const l = linkings.find((x) => x.manualId === manualId && !x.closedAt);
      return l ? { id: l.id, manualId: l.manualId, targetId: l.targetId, movedAppointmentIds: l.movedAppointmentIds, pending: !l.approvedAt } : null;
    },
    approveLinking: async (id, at, moved) => void Object.assign(linkings.find((l) => l.id === id)!, { approvedAt: at, movedAppointmentIds: moved }),
    clearPhone: async (id) => void (customers.get(id)!.phone = null),
    closeLinking: async (id, at) => void (linkings.find((l) => l.id === id)!.closedAt = at),
    pendingLinkings: async () =>
      linkings
        .filter((l) => !l.closedAt && !l.approvedAt)
        .reverse()
        .map((l) => ({ id: l.id, manualId: l.manualId, manualName: customers.get(l.manualId)!.fullName, targetId: l.targetId, targetName: customers.get(l.targetId)!.fullName, linkedAt: l.at })),
    linkedToHolders: async (holderIds) =>
      linkings
        .filter((l) => !l.closedAt && l.approvedAt)
        .flatMap((l) => {
          const target = customers.get(l.targetId)!;
          const holder = target.role === "holder" ? target : holderOf(target);
          if (!holder || !holderIds.includes(holder.id)) return [];
          return [{ holderId: holder.id, manualId: l.manualId, name: customers.get(l.manualId)!.fullName, via: target.role === "dependent" ? target.fullName : null }];
        }),
    anonymize: async (id) => void Object.assign(customers.get(id)!, { anonymized: true, fullName: "Cliente dado de baja", birthday: null, nickname: null }),
  };
  const store: CustomersStore = { transaction: (fn) => fn(tx), read: (fn) => fn(tx) };
  return { store, customers, devices, demo, attempts, phoneChanges, tx, upcoming, appts, linkings };
}
