import { and, desc, eq, sql } from "drizzle-orm";
import { RETRY_RULES, cardExpired, customerName, formatMoney, invoiceBalance, paymentMethodLabel } from "@crewdesk/shared";
import { db } from "../db";
import { customerPaymentMethods, invoicePayments, invoices, paymentFailures } from "../db/schema";
import { failureView, latestFailure } from "./paymentFailures";
import { chargeInvoice, payingFor } from "./paymentMethods";
import { companyToday } from "./payRates";
import { stripeConfig } from "./stripe";

/**
 * "Retry the Payment" (an automation's action) and the lists that go with failed payments.
 *
 * The retry keeps to these whatever the automation says (RETRY_RULES):
 *  - only an invoice that's still unpaid, and that a payment has failed on;
 *  - the card or bank account on file for that property at that moment, so one the customer updated is used;
 *  - not while a bank payment for it is on its way;
 *  - not the same card or account again when its bank said never to (lost, stolen, closed, not authorized),
 *    and a bank account only after "not enough funds";
 *  - at most once a day, 4 times in all, twice for a bank account.
 */

export type RetryOutcome = { status: "done" | "skipped" | "failed"; detail: string };
const skip = (detail: string): RetryOutcome => ({ status: "skipped", detail });
const HOUR = 3_600_000;

export async function retryPayment(companyId: string, invoiceId: string, now = new Date()): Promise<RetryOutcome> {
  const [inv] = await db.select().from(invoices).where(and(eq(invoices.id, invoiceId), eq(invoices.companyId, companyId)));
  if (!inv) return skip("The invoice was deleted");
  if (inv.status === "void") return skip("The invoice was voided");
  if (inv.status === "draft" || inv.number == null) return skip("The invoice hasn't been sent");
  if (inv.status === "paid" || invoiceBalance(inv) <= 0) return skip("The invoice is paid");
  const last = await latestFailure(inv.id);
  if (!last) return skip("No payment has failed on this invoice, so there's nothing to retry");
  const [{ pending }] = await db.select({ pending: sql<number>`coalesce(sum(${invoicePayments.amountCents}), 0)::int` }).from(invoicePayments)
    .where(and(eq(invoicePayments.invoiceId, inv.id), eq(invoicePayments.status, "pending")));
  if (pending >= invoiceBalance(inv)) return skip("A bank payment for this invoice is on its way");
  if (!(await stripeConfig(companyId))) return { status: "failed", detail: "Online payments aren't set up (Settings → Integrations → Stripe)" };
  const { method } = await payingFor(companyId, inv);
  if (!method) return skip("There's no card or bank account on file to charge");
  const label = paymentMethodLabel(method);
  const bank = method.type === "ach";
  // The bank's "never again" is about that card or account: a different one on file now may be tried.
  if (!last.retryable && last.paymentMethodId === method.id) return skip(`Not retried: ${label} can't be tried again (${last.reason})`);
  if (inv.payRetries >= RETRY_RULES.total) return skip(`Not retried: this invoice has already been retried ${RETRY_RULES.total} times`);
  if (bank && inv.payBankRetries >= RETRY_RULES.bank) return skip(`Not retried: a bank account is retried at most ${RETRY_RULES.bank} times`);
  if (inv.payRetryAt && now.getTime() - inv.payRetryAt.getTime() < RETRY_RULES.hoursApart * HOUR) return skip("Not retried: this invoice was already retried in the last day");
  // Counted before Stripe is asked, and only by whoever gets here first.
  const [mine] = await db.update(invoices).set({ payRetries: inv.payRetries + 1, payBankRetries: inv.payBankRetries + (bank ? 1 : 0), payRetryAt: now })
    .where(and(eq(invoices.id, inv.id), eq(invoices.payRetries, inv.payRetries))).returning({ id: invoices.id });
  if (!mine) return skip("Another retry of this invoice was already under way");
  const nth = `Retry ${inv.payRetries + 1} of ${RETRY_RULES.total}`;
  try {
    const r = await chargeInvoice(companyId, inv.id, { methodId: method.id, source: "retry" });
    const status = (r as { status?: string }).status;
    return { status: "done", detail: status === "pending" ? `${nth}: a bank payment of ${formatMoney(r.amountCents)} from ${r.method} is on its way (about 4 business days)` : `${nth}: charged ${formatMoney(r.amountCents)} to ${r.method}` };
  } catch (e) {
    return { status: "failed", detail: `${nth} didn't go through. ${(e as Error).message}`.slice(0, 300) };
  }
}

type AttentionRow = {
  id: string; number: number | null; status: string; due_date: string; total_cents: number; paid_cents: number; credited_cents: number; pay_retries: number; pay_retry_at: Date | null; property_id: string | null;
  customer_id: string; kind: string; first_name: string | null; last_name: string | null; company_name: string | null;
  f_id: string; f_at: Date; f_source: string; f_method_type: string; f_method: string | null; f_amount: number; f_reason: string; f_retryable: boolean; f_method_id: string | null;
  pending: number; next_retry: Date | null; total: number;
};

/**
 * "Needs attention": every unpaid invoice whose newest payment failed, with why and what happens next. One
 * drops off when it's paid, voided, covered by a bank payment on its way, or marked as dealt with (until
 * another payment on it fails). It doesn't depend on any automation being on.
 */
export async function failedPayments(companyId: string, o: { limit?: number } = {}) {
  const rows = (await db.execute<AttentionRow & Record<string, unknown>>(sql`
    select i.id, i.number, i.status, i.due_date, i.total_cents, i.paid_cents, i.credited_cents, i.pay_retries, i.pay_retry_at, i.property_id,
      c.id as customer_id, c.kind, c.first_name, c.last_name, c.company_name,
      f.id as f_id, f.created_at as f_at, f.source as f_source, f.method_type as f_method_type, f.method_label as f_method, f.amount_cents as f_amount, f.reason as f_reason, f.retryable as f_retryable, f.payment_method_id as f_method_id,
      coalesce((select sum(p.amount_cents) from invoice_payments p where p.invoice_id = i.id and p.status = 'pending'), 0)::int as pending,
      (select min(s.due_at) from automation_steps s join automation_runs r on r.id = s.run_id
        where r.subject_type = 'invoice' and r.subject_id = i.id and r.status = 'running' and s.status in ('waiting', 'review') and s.action->>'action' = 'retry_payment') as next_retry,
      count(*) over()::int as total
    from invoices i
    join customers c on c.id = i.customer_id
    join lateral (select * from payment_failures pf where pf.invoice_id = i.id order by pf.created_at desc limit 1) f on true
    where i.company_id = ${companyId} and i.status in ('sent', 'partial') and i.total_cents - i.paid_cents - i.credited_cents > 0
      and (i.pay_fail_handled_at is null or i.pay_fail_handled_at < f.created_at)
      and coalesce((select sum(p.amount_cents) from invoice_payments p where p.invoice_id = i.id and p.status = 'pending'), 0) < i.total_cents - i.paid_cents - i.credited_cents
    order by f.created_at desc
    limit ${o.limit ?? 200}`)).rows as AttentionRow[];
  return {
    total: rows[0]?.total ?? 0,
    rows: rows.map((r) => ({
      invoiceId: r.id, number: r.number, dueDate: r.due_date, balanceCents: r.total_cents - r.paid_cents - r.credited_cents,
      customer: { id: r.customer_id, name: customerName({ kind: r.kind, firstName: r.first_name, lastName: r.last_name, companyName: r.company_name } as never) },
      failure: { id: r.f_id, at: new Date(r.f_at), source: r.f_source, methodType: r.f_method_type, method: r.f_method, amountCents: r.f_amount, reason: r.f_reason, retryable: r.f_retryable },
      retries: r.pay_retries, retriesLeft: Math.max(0, RETRY_RULES.total - r.pay_retries), nextRetryAt: r.next_retry ? new Date(r.next_retry) : null,
    })),
  };
}

/** An invoice's failed payments, newest first (for its own page). */
export async function invoiceFailures(invoiceId: string) {
  return (await db.select().from(paymentFailures).where(eq(paymentFailures.invoiceId, invoiceId)).orderBy(desc(paymentFailures.createdAt)).limit(20)).map(failureView);
}

/**
 * Cards and bank accounts to look at: cards that run out within `days` days (or already have), and any whose
 * last charge failed. For customers who are still active, so nobody chases a card for a cancelled account.
 */
export async function methodsToWatch(companyId: string, o: { days?: number } = {}) {
  const today = await companyToday(companyId);
  const days = o.days ?? 30;
  const [y, mo] = today.split("-").map(Number);
  // A card is good through the last day of its month: "within N days" is by that day.
  const until = new Date(Date.parse(`${today}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const [uy, um] = until.split("-").map(Number);
  type Row = typeof customerPaymentMethods.$inferSelect & { kind: string; first_name: string | null; last_name: string | null; company_name: string | null; customer_status: string; autopay: boolean; properties: number };
  const rows = (await db.execute<Row & Record<string, unknown>>(sql`
    select m.id, m.customer_id as "customerId", m.type, m.brand, m.last4, m.exp_month as "expMonth", m.exp_year as "expYear", m.bank_name as "bankName", m.account_type as "accountType",
      m.is_default as "isDefault", m.last_failed_at as "lastFailedAt", m.last_fail_reason as "lastFailReason",
      c.kind, c.first_name, c.last_name, c.company_name, c.status as customer_status, c.autopay,
      (select count(*) from properties p where p.payment_method_id = m.id)::int as properties
    from customer_payment_methods m join customers c on c.id = m.customer_id
    where m.company_id = ${companyId} and c.status <> 'cancelled' and not coalesce(c.sample, false)
      and (m.last_failed_at is not null or (m.type = 'card' and m.exp_year is not null and m.exp_month is not null and m.exp_year * 12 + m.exp_month <= ${uy * 12 + um}))
    order by m.exp_year asc nulls last, m.exp_month asc nulls last, m.last_failed_at desc nulls last
    limit 500`)).rows as Row[];
  const view = (r: Row) => {
    const expired = cardExpired(r, today);
    // The last day the card works: the end of its month.
    const lastDay = r.expYear && r.expMonth ? new Date(Date.UTC(r.expYear, r.expMonth, 0)).toISOString().slice(0, 10) : null;
    return {
      id: r.id, label: paymentMethodLabel(r), type: r.type, expMonth: r.expMonth, expYear: r.expYear, expired, isDefault: r.isDefault, autopay: r.autopay, properties: r.properties,
      daysLeft: lastDay ? Math.round((Date.parse(`${lastDay}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000) : null,
      failedAt: r.lastFailedAt ? new Date(r.lastFailedAt) : null, failReason: r.lastFailReason,
      customer: { id: r.customerId, name: customerName({ kind: r.kind, firstName: r.first_name, lastName: r.last_name, companyName: r.company_name } as never) },
    };
  };
  const all = rows.map(view);
  return {
    today, days,
    expiring: all.filter((m) => m.type === "card" && !m.expired && m.daysLeft != null && m.daysLeft <= days),
    // Expired in the last year: older ones are long dealt with (or the customer pays another way).
    expired: all.filter((m) => m.expired && m.expYear! * 12 + m.expMonth! >= y * 12 + mo - 12),
    failed: all.filter((m) => m.failedAt).sort((a, b) => b.failedAt!.getTime() - a.failedAt!.getTime()),
  };
}
