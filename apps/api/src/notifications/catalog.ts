import { bn } from '@barakah/shared';

/**
 * Notification templates and channel policy (Doc.md section 10).
 *
 * Each template declares:
 *   - channels: which channels to queue at creation time
 *   - pushFallback: when true, a push that is sent but not opened within
 *     `push_to_sms_fallback_hours` gets an SMS via the sms_fallback job
 *   - ignoreSmsOptOut: SMS is sent even when the member disabled SMS
 *   - ignoreQuietHours: can be sent between 21:00 and 08:00 Asia/Dhaka
 *
 * All user-facing text is Bengali. Placeholders are rendered with the key set
 * the caller provides.
 */

export type NotificationTemplate =
  | 'due_reminder'
  | 'fine_notice'
  | 'fine_cancelled'
  | 'member_onboarded'
  | 'payment_submitted_ack'
  | 'payment_confirmed'
  | 'payment_rejected'
  | 'vote_opened'
  | 'vote_closing'
  | 'vote_reminder'
  | 'vote_result'
  | 'suspension_notice'
  | 'reinstatement_notice'
  | 'entry_quote'
  | 'settlement_payout'
  | 'constitution_updated'
  | 'cashier_daily_summary'
  | 'pending_payment_alert'
  | 'rent_overdue'
  | 'reconciliation_mismatch'
  | 'backup_failed'
  | 'backup_missing'
  | 'backup_weekly_ok'
  | 'custom_notice'
  | 'ledger_verify_failed'
  | 'final_notice'
  | 'meeting_reminder'
  | 'absence_fine'
  | 'charity_year_end'
  | 'zakat_info'
  | 'device_event'
  | 'valuation_review'
  | 'valuation_updated'
  | 'valuation_rejected'
  | 'custodian_assigned';

interface TemplateMeta {
  channels: readonly ('push' | 'sms')[];
  pushFallback?: boolean;
  ignoreSmsOptOut?: boolean;
  ignoreQuietHours?: boolean;
  /** Some templates target only privileged roles; the caller filters recipients. */
  roleRecipients?: readonly ('cashier' | 'auditor' | 'member')[];
}

export const TEMPLATE_META: Record<NotificationTemplate, TemplateMeta> = {
  due_reminder: { channels: ['push', 'sms'], pushFallback: true, roleRecipients: ['member'] },
  fine_notice: {
    channels: ['push', 'sms'],
    ignoreSmsOptOut: true,
    roleRecipients: ['member'],
  },
  // A late fine cancelled because the money had arrived on time (ASSUMPTIONS 130).
  fine_cancelled: { channels: ['push'], roleRecipients: ['member'] },
  member_onboarded: { channels: ['push', 'sms'], roleRecipients: ['member'] },
  payment_submitted_ack: { channels: ['push'], roleRecipients: ['member'] },
  payment_confirmed: { channels: ['push', 'sms'], pushFallback: true, roleRecipients: ['member'] },
  payment_rejected: { channels: ['push', 'sms'], roleRecipients: ['member'] },
  vote_opened: { channels: ['push'], roleRecipients: ['member'] },
  vote_closing: { channels: ['push'], roleRecipients: ['member'] },
  // Sent by the cashier to members who have not voted yet (owner request).
  vote_reminder: { channels: ['push'], roleRecipients: ['member'] },
  vote_result: { channels: ['push'], roleRecipients: ['member'] },
  suspension_notice: {
    channels: ['push', 'sms'],
    ignoreSmsOptOut: true,
    roleRecipients: ['member'],
  },
  reinstatement_notice: {
    channels: ['push', 'sms'],
    roleRecipients: ['member'],
  },
  entry_quote: { channels: ['push', 'sms'], roleRecipients: ['member'] },
  settlement_payout: {
    channels: ['push', 'sms'],
    ignoreSmsOptOut: true,
    roleRecipients: ['member'],
  },
  constitution_updated: { channels: ['push'], roleRecipients: ['member'] },
  cashier_daily_summary: { channels: ['push'], roleRecipients: ['cashier', 'auditor'] },
  pending_payment_alert: { channels: ['push'], roleRecipients: ['cashier'] },
  rent_overdue: { channels: ['push'], roleRecipients: ['cashier'] },
  reconciliation_mismatch: { channels: ['push'], roleRecipients: ['cashier', 'auditor'] },
  backup_failed: {
    channels: ['push', 'sms'],
    ignoreSmsOptOut: true,
    ignoreQuietHours: true,
    roleRecipients: ['cashier', 'auditor'],
  },
  // The daily check found no successful backup in the last 26 hours (the sidecar may not be running at all).
  backup_missing: {
    channels: ['push', 'sms'],
    ignoreSmsOptOut: true,
    roleRecipients: ['cashier', 'auditor'],
  },
  // Every Friday, when backups are fine, so the cashier and auditor know the alerts would reach them.
  backup_weekly_ok: { channels: ['push'], roleRecipients: ['cashier', 'auditor'] },
  // A message the cashier writes (ASSUMPTIONS 123). SMS is added only when the cashier ticks it.
  custom_notice: { channels: ['push'], roleRecipients: ['member'] },
  ledger_verify_failed: {
    channels: ['push', 'sms'],
    ignoreSmsOptOut: true,
    ignoreQuietHours: true,
    roleRecipients: ['cashier', 'auditor'],
  },
  final_notice: {
    channels: ['push', 'sms'],
    ignoreSmsOptOut: true,
    roleRecipients: ['member'],
  },
  // Meetings are often after Isha: a reminder held back by quiet hours would arrive after the meeting.
  meeting_reminder: { channels: ['push'], ignoreQuietHours: true, roleRecipients: ['member'] },
  absence_fine: {
    channels: ['push', 'sms'],
    ignoreSmsOptOut: true,
    roleRecipients: ['member'],
  },
  charity_year_end: { channels: ['push'], roleRecipients: ['cashier', 'auditor'] },
  zakat_info: { channels: ['push'], roleRecipients: ['member'] },
  device_event: { channels: ['push'], roleRecipients: ['auditor'] },
  // A shop's value update (ASSUMPTIONS 115): the auditor reviews a rise, everyone hears the result.
  valuation_review: { channels: ['push'], roleRecipients: ['auditor'] },
  valuation_updated: { channels: ['push'], roleRecipients: ['member'] },
  valuation_rejected: { channels: ['push'], roleRecipients: ['member'] },
  custodian_assigned: { channels: ['push'], roleRecipients: ['member'] },
};

/** The templates that may reach a phone during quiet hours. */
export const NIGHT_TEMPLATES = (Object.keys(TEMPLATE_META) as NotificationTemplate[]).filter(
  (template) => TEMPLATE_META[template].ignoreQuietHours,
);

function dhakaDateParts(date: Date): { year: number; month: number; day: number; hour: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0');
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') };
}

/** Quiet hours are 21:00 to 08:00 Asia/Dhaka (spec 10, assumption 10). */
export function isInQuietHours(date: Date): boolean {
  return dhakaDateParts(date).hour >= 21 || dhakaDateParts(date).hour < 8;
}

/** Round a time up to 08:00 Asia/Dhaka if it falls inside quiet hours for non-exempt templates. */
export function nextAllowedSendTime(date: Date): Date {
  if (!isInQuietHours(date)) return date;
  const { year, month, day, hour } = dhakaDateParts(date);
  // 08:00 in Dhaka (UTC+6, no daylight saving) is 02:00 UTC, whatever the machine's own time zone is.
  return new Date(Date.UTC(year, month - 1, day + (hour >= 21 ? 1 : 0), 2));
}

function render(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_m, key) => vars[key] ?? `{${key}}`);
}

export interface RenderResult {
  body: string;
  title?: string;
}

export function renderNotification(
  template: NotificationTemplate,
  vars: Record<string, string | undefined>,
): RenderResult {
  const catalog = (bn as unknown as Record<string, Record<string, string> | undefined>).notif;
  const text = catalog?.[template as string] ?? `{${template as string}}`;
  const definedVars: Record<string, string> = {};
  for (const [k, v] of Object.entries(vars)) {
    if (v !== undefined) definedVars[k] = v;
  }
  const body = render(text, definedVars);
  const title: string | undefined =
    template === 'cashier_daily_summary'
      ? ((bn as unknown as { app?: { shortName?: string } }).app?.shortName)
      : template === 'custom_notice'
        ? definedVars.title
        : undefined;
  return { title, body };
}

/** Build a stable dedupe key from template, member and an optional entity/date label. */
export function dedupeKey(
  template: NotificationTemplate,
  memberId: string,
  label?: string,
): string {
  return label ? `${template}:${memberId}:${label}` : `${template}:${memberId}`;
}
