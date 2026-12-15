// API pública del módulo Avisos (spec 006). Contrato de la 007 y la 008 (plan §4): Recipient, NoticeKind,
// NoticeAction, NoticeData, NotifyInput, NotifyResult, Notifier y ACTION_MODE. El resto lo usan src/server y la
// interfaz.
export {
  ACTION_LABEL,
  ACTION_MODE,
  isNoticeAction,
  openActionUrl,
  type NoticeAction,
  type NoticeAudience,
  type NoticeData,
  type NoticeKind,
  type NotifyInput,
  type Recipient,
} from "./domain/notice";
export { noticesForAppointmentEvent, type AppointmentFact } from "./domain/from-appointment-event";
export { relativeDay } from "./domain/render";
export { pushSetupState, type PushEnvironment, type PushSetupState } from "./domain/setup-state";
export type {
  ActionSigner,
  BrowserSubscription,
  Mailbox,
  NotificationsDeps,
  NotificationsTx,
  Notifier,
  NotifyResult,
  PendingNotification,
  PushSender,
  RecipientDirectory,
  Resolution,
  StoredSubscription,
  InboxRow,
  NewNotification,
  PushStatus,
} from "./application/ports";
export { forgetCustomer, forgetUser, notify, sendTest } from "./application/notify";
export { deliverPending, pushPayload, type DeliveryCounts } from "./application/delivery";
export { subscribe, unsubscribe } from "./application/subscriptions";
export { getInbox, markInboxRead, unreadCount, INBOX_DAYS, type InboxItem, type InboxState } from "./application/inbox";
export { useNoticeAction, type UsedAction } from "./application/actions";
