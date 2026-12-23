import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import cookie from "@fastify/cookie";
import jwt from "@fastify/jwt";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import { registerErrorHandler } from "./lib/errors";
import { cpuMark, cpuReport, recordRequest } from "./lib/cpuMeter";
import { leaderState } from "./lib/leader";
import { lastGoodSeen } from "./lib/backupChecks";
import { storageWhere } from "./lib/storage";
import { liveStamp } from "./lib/source-stamp";
import { SESSION_COOKIE } from "./lib/auth";
import authRoutes from "./routes/auth";
import appLockRoutes from "./routes/appLock";
import fieldRoutes, { fieldPaymentRoutes } from "./routes/field";
import fieldSalesRoutes, { fieldMeasureRoutes } from "./routes/fieldSales";
import employeeRoutes from "./routes/employees";
import documentRoutes, { documentViewRoutes } from "./routes/documents";
import timeRoutes from "./routes/time";
import ptoRoutes from "./routes/pto";
import holidayRoutes from "./routes/holidays";
import reviewRoutes from "./routes/reviews";
import attendanceRoutes from "./routes/attendance";
import trainingRoutes from "./routes/training";
import accountingRoutes from "./routes/accounting";
import hiringRoutes from "./routes/hiring";
import onboardingRoutes from "./routes/onboarding";
import assetRoutes from "./routes/assets";
import workOrderRoutes from "./routes/workOrders";
import inspectionRoutes from "./routes/inspections";
import payrollRoutes from "./routes/payroll";
import payPeriodRoutes from "./routes/payPeriods";
import recycleBinRoutes from "./routes/recycleBin";
import permissionRoutes from "./routes/permissions";
import companyRoutes from "./routes/company";
import dashboardRoutes from "./routes/dashboard";
import kpiRoutes from "./routes/kpi";
import { claudeAppRoutes, claudePublicRoutes } from "./routes/claude";
import { apiV1Routes } from "./routes/apiV1";
import developerRoutes from "./routes/developer";
import notificationRoutes from "./routes/notifications";
import shiftRoutes from "./routes/shifts";
import unsubscribeRoutes from "./routes/unsubscribe";
import availabilityRoutes from "./routes/availability";
import mapCodeRoutes from "./routes/mapCodes";
import jobRoutes from "./routes/jobs";
import taxFormRoutes from "./routes/taxForms";
import wikiRoutes from "./routes/wiki";
import jobSiteRoutes from "./routes/jobSites";
import helpRoutes from "./routes/help";
import extraPayRoutes from "./routes/extraPay";
import fuelRoutes from "./routes/fuel";
import calendarRoutes from "./routes/calendar";
import publicCompanyRoutes from "./routes/publicCompany";
import sprayMixRoutes from "./routes/sprayMix";
import tankCalculatorRoutes from "./routes/tankCalculator";
import measurementRoutes from "./routes/measurements";
import customerRoutes from "./routes/customers";
import customerMessageRoutes from "./routes/customerMessages";
import paymentMethodRoutes from "./routes/paymentMethods";
import cardLinkRoutes, { publicCardLinkRoutes } from "./routes/cardLinks";
import customerPageRoutes from "./routes/customerPage";
import estimateRoutes, { publicEstimateRoutes } from "./routes/estimates";
import textingRoutes, { textingHookRoutes } from "./routes/texting";
import emailReplyRoutes, { emailInRoutes } from "./routes/emailReplies";
import automationRoutes from "./routes/automations";
import myDayRoutes from "./routes/myDay";
import waitlistRoutes from "./routes/waitlist";
import dispatchRoutes from "./routes/dispatch";
import truckRoutes from "./routes/trucks";
import backupRoutes from "./routes/backups";
import backupReportRoutes from "./routes/backupReport";
import weatherRoutes from "./routes/weather";
import templateRoutes, { emailImageRoutes, trackRoutes } from "./routes/templates";
import customerNoticeRoutes, { publicServiceRoutes, reviewClickRoutes } from "./routes/customerNotices";
import previsitRoutes from "./routes/previsit";
import { campaignTrackRoutes, emailEventRoutes } from "./routes/emailEvents";
import docRoutes from "./routes/docs";
import visitFormRoutes from "./routes/visitForms";
import propertyRoutes from "./routes/properties";
import crmSettingsRoutes from "./routes/crmSettings";
import searchRoutes from "./routes/search";
import todoRoutes from "./routes/todos";
import offSeasonRoutes from "./routes/offSeasons";
import customFieldRoutes from "./routes/customFields";
import eventRoutes from "./routes/events";
import visitRoutes from "./routes/visits";
import crewRoutes from "./routes/crews";
import packageRoutes from "./routes/packages";
import { flushBillingSync } from "./lib/billingSync";
import serviceTypeRoutes from "./routes/serviceTypes";
import productRoutes from "./routes/products";
import chemicalTrackingRoutes from "./routes/chemicalTracking";
import chemicalRecordRoutes from "./routes/chemicalRecords";
import productLabelRoutes, { productLabelViewRoutes } from "./routes/productLabels";
import lawnPictureRoutes, { lawnPictureViewRoutes } from "./routes/lawnPicture";
import fieldNoteRoutes, { propertyPhotoRoutes } from "./routes/fieldNotes";
import closeoutRoutes from "./routes/closeout";
import reportRoutes from "./routes/reports";
import invoiceRoutes from "./routes/invoices";
import invoiceLayoutRoutes from "./routes/invoiceLayout";
import creditRoutes from "./routes/credits";
import prepaymentRoutes, { prepayLinkRoutes } from "./routes/prepayments";
import paymentRoutes from "./routes/payments";
import statementRoutes from "./routes/statements";
import levelBillingRoutes from "./routes/levelBilling";
import estimateTemplateRoutes from "./routes/estimateTemplates";
import estimateLayoutRoutes from "./routes/estimateLayouts";
import prepayOfferRoutes from "./routes/prepayOffers";
import { stripeSettingsRoutes, stripeWebhookRoutes } from "./routes/stripe";
import { payLinkRoutes, portalRoutes } from "./routes/portal";
import websiteRoutes, { publicWebsiteRoutes } from "./routes/website";
import companyDefaultsRoutes from "./routes/companyDefaults";

export interface AppOptions {
  logger?: boolean;
  /**
   * Mount point for the API. Development and tests serve it at the root of
   * its own port; production serves it under "/api" next to the website.
   */
  prefix?: string;
}

export async function buildApp(opts: AppOptions = {}) {
  const app = Fastify({
    logger: opts.logger ?? true,
    // Behind the host's proxy, so req.ip (recorded with e-signatures) is the real client.
    trustProxy: process.env.NODE_ENV === "production",
  });

  const secret = process.env.JWT_SECRET;
  if (!secret && process.env.NODE_ENV === "production") throw new Error("JWT_SECRET must be set in production");

  const origins = (process.env.CORS_ORIGINS ?? "http://localhost:3000").split(",");
  const publicSite = `${opts.prefix ?? ""}/public/website/`;
  await app.register(cors, {
    delegator: (req, cb) => {
      // The company's public website lives at another address and sends its forms from there. Nothing under
      // /public/website uses a sign-in, so any site may call it, and never with the session cookie.
      if (req.url.startsWith(publicSite)) return cb(null, { origin: "*", methods: ["GET", "HEAD", "POST"], credentials: false, maxAge: 86400 });
      cb(null, {
        origin: origins,
        // @fastify/cors only allows GET/HEAD/POST by default; the web app also edits and deletes.
        methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
        credentials: true,
      });
    },
  });
  await app.register(cookie);
  // The website's session lives in an HttpOnly cookie; the phone app sends a bearer token.
  await app.register(jwt, { secret: secret ?? "dev-only-secret", sign: { expiresIn: "7d" }, cookie: { cookieName: SESSION_COOKIE, signed: false } });
  await app.register(multipart, { limits: { fileSize: 25 * 1024 * 1024 } });
  // Opt-in per route (sign-in endpoints set config.rateLimit).
  await app.register(rateLimit, { global: false });
  registerErrorHandler(app);
  // Every answer is personal and changes as people edit, so no proxy or browser may keep a copy.
  // Without this, a host's cache (e.g. SiteGround's dynamic cache) can keep serving an old schedule
  // after a shift is deleted. Routes that set their own caching (photos, logo) keep it.
  // Let background Bigcapital syncs finish before shutting down.
  app.addHook("onClose", async () => { await flushBillingSync(); });
  // Each kind of request's processor time, for /api/health (lib/cpuMeter). Pages handed to the website (the "/*"
  // catch-all in main.ts) are counted there.
  const started = new WeakMap<object, ReturnType<typeof cpuMark>>();
  app.addHook("onRequest", async (req) => { started.set(req, cpuMark()); });
  app.addHook("onResponse", async (req) => {
    const m = started.get(req);
    const route = req.routeOptions?.url;
    if (!m || route === "/*") return;
    const now = cpuMark();
    recordRequest(`${req.method} ${route ?? "(no route)"}`, now.cpu - m.cpu, now.at - m.at);
  });
  app.addHook("onSend", async (_req, reply, payload) => {
    if (!reply.hasHeader("cache-control")) reply.header("Cache-Control", "private, no-store");
    return payload;
  });
  // Moving servers (MAINTENANCE=on): everything can be looked at, nothing changed, so the last backup the old server
  // makes holds everything. Phones keep what they couldn't send and send it to the new server.
  app.addHook("onRequest", async (req, reply) => {
    if (!maintenanceOn() || ["GET", "HEAD", "OPTIONS"].includes(req.method)) return;
    const path = req.url.split("?")[0];
    if (/\/jobs\/(backup|copy-uploads)$/.test(path)) return;
    return reply.code(503).header("Retry-After", "600").send({ error: MAINTENANCE_MESSAGE, code: "maintenance" });
  });
  await app.register(apiRoutes, { prefix: opts.prefix ?? "" });
  // Claude's connector lives at the site's root, where Claude looks: /mcp, /oauth/* and /.well-known/*.
  await app.register(claudePublicRoutes, { apiPrefix: opts.prefix ?? "", root: app });
  // The open API (keys from Settings → Integrations → API): /api/v1 in production.
  await app.register(apiV1Routes, { prefix: `${opts.prefix ?? ""}/v1`, apiPrefix: opts.prefix ?? "", root: app });
  return app;
}

async function apiRoutes(app: FastifyInstance) {
  // `build` says which code this server is running (see lib/source-stamp.ts).
  // `load`: processor time since the server started, and what used the most (no customer data; see lib/cpuMeter.ts).
  // `timers`: whether this copy runs the timers (lib/leader.ts); `files`: where uploads are kept; `maintenance`: moving.
  // `lastBackup`: when the newest good backup was made, as last seen by the 10-minute backup watch (no extra work here).
  app.get("/health", async () => ({ ok: true, build: liveStamp(), timers: leaderState(), files: storageWhere(), ...(maintenanceOn() ? { maintenance: true } : {}), ...(lastGoodSeen() !== undefined ? { lastBackup: lastGoodSeen() } : {}), load: cpuReport() }));
  // The keep-alive's request (main.ts): as little work as a request can be.
  app.get("/ping", async () => "ok");

  await app.register(authRoutes, { prefix: "/auth" });
  await app.register(appLockRoutes, { prefix: "/app-lock" });
  await app.register(fieldRoutes, { prefix: "/field" });
  await app.register(fieldPaymentRoutes, { prefix: "/field" });
  await app.register(fieldSalesRoutes, { prefix: "/field" });
  await app.register(fieldMeasureRoutes, { prefix: "/field" });
  await app.register(employeeRoutes, { prefix: "/employees" });
  await app.register(documentRoutes, { prefix: "/documents" });
  await app.register(documentViewRoutes, { prefix: "/documents/view" });
  await app.register(timeRoutes, { prefix: "/time" });
  await app.register(ptoRoutes, { prefix: "/pto" });
  await app.register(holidayRoutes, { prefix: "/holidays" });
  await app.register(reviewRoutes, { prefix: "/reviews" });
  await app.register(attendanceRoutes, { prefix: "/attendance" });
  await app.register(trainingRoutes, { prefix: "/training" });
  await app.register(accountingRoutes, { prefix: "/accounting" });
  await app.register(hiringRoutes);
  await app.register(onboardingRoutes, { prefix: "/onboarding" });
  await app.register(assetRoutes, { prefix: "/assets" });
  await app.register(workOrderRoutes, { prefix: "/work-orders" });
  await app.register(inspectionRoutes, { prefix: "/inspections" });
  await app.register(payrollRoutes, { prefix: "/payroll" });
  await app.register(payPeriodRoutes, { prefix: "/pay-periods" });
  await app.register(recycleBinRoutes, { prefix: "/recycle-bin" });
  await app.register(permissionRoutes, { prefix: "/permissions" });
  await app.register(companyRoutes, { prefix: "/company" });
  await app.register(dashboardRoutes, { prefix: "/dashboard" });
  await app.register(kpiRoutes, { prefix: "/kpi" });
  await app.register(claudeAppRoutes, { prefix: "/oauth" });
  await app.register(developerRoutes, { prefix: "/developer" });
  await app.register(notificationRoutes, { prefix: "/notifications" });
  await app.register(shiftRoutes, { prefix: "/shifts" });
  await app.register(unsubscribeRoutes, { prefix: "/public/unsubscribe" });
  await app.register(availabilityRoutes, { prefix: "/availability" });
  await app.register(jobRoutes, { prefix: "/jobs" });
  await app.register(mapCodeRoutes, { prefix: "/map-codes" });
  await app.register(taxFormRoutes, { prefix: "/tax-forms" });
  await app.register(wikiRoutes, { prefix: "/wiki" });
  await app.register(jobSiteRoutes, { prefix: "/job-sites" });
  await app.register(helpRoutes, { prefix: "/help" });
  await app.register(extraPayRoutes, { prefix: "/extra-pay" });
  await app.register(fuelRoutes, { prefix: "/fuel" });
  // Public (the secret link is the key): calendar subscriptions.
  await app.register(calendarRoutes, { prefix: "/calendar" });
  await app.register(publicCompanyRoutes, { prefix: "/public/company" });
  await app.register(publicWebsiteRoutes, { prefix: "/public/website" });
  await app.register(backupReportRoutes, { prefix: "/backup-report" });
  await app.register(websiteRoutes, { prefix: "/website" });
  await app.register(companyDefaultsRoutes, { prefix: "/company-defaults" });
  await app.register(sprayMixRoutes, { prefix: "/spray-mixes" });
  await app.register(tankCalculatorRoutes, { prefix: "/tank-calculator" });
  await app.register(measurementRoutes, { prefix: "/measurements" });
  await app.register(customerRoutes, { prefix: "/customers" });
  await app.register(customerMessageRoutes, { prefix: "/customer-messages" });
  await app.register(paymentMethodRoutes, { prefix: "/customers" });
  await app.register(cardLinkRoutes, { prefix: "/customers" });
  await app.register(customerPageRoutes, { prefix: "/customers" });
  await app.register(estimateRoutes, { prefix: "/estimates" });
  await app.register(textingHookRoutes, { prefix: "/texting/hooks" });
  await app.register(textingRoutes, { prefix: "/texting" });
  await app.register(emailInRoutes, { prefix: "/email-in" });
  await app.register(emailReplyRoutes, { prefix: "/email-replies" });
  await app.register(automationRoutes, { prefix: "/automations" });
  await app.register(myDayRoutes, { prefix: "/my-day" });
  await app.register(waitlistRoutes, { prefix: "/waitlist" });
  await app.register(dispatchRoutes, { prefix: "/dispatch" });
  await app.register(truckRoutes, { prefix: "/trucks" });
  await app.register(backupRoutes, { prefix: "/backups" });
  await app.register(weatherRoutes, { prefix: "/weather" });
  await app.register(templateRoutes, { prefix: "/templates" });
  await app.register(docRoutes, { prefix: "/docs" });
  await app.register(visitFormRoutes, { prefix: "/visit-forms" });
  await app.register(trackRoutes, { prefix: "/public/t" });
  await app.register(reviewClickRoutes, { prefix: "/public/t/r" });
  await app.register(campaignTrackRoutes, { prefix: "/public/t/c" });
  await app.register(emailEventRoutes, { prefix: "/public/email-events" });
  await app.register(publicServiceRoutes, { prefix: "/public/service" });
  await app.register(customerNoticeRoutes, { prefix: "/customer-notices" });
  await app.register(previsitRoutes, { prefix: "/previsit" });
  await app.register(emailImageRoutes, { prefix: "/public/email-image" });
  await app.register(publicEstimateRoutes, { prefix: "/public/estimates" });
  await app.register(publicCardLinkRoutes, { prefix: "/public/card-links" });
  await app.register(propertyRoutes, { prefix: "/properties" });
  await app.register(crmSettingsRoutes, { prefix: "/crm" });
  await app.register(searchRoutes, { prefix: "/search" });
  await app.register(todoRoutes, { prefix: "/todos" });
  await app.register(offSeasonRoutes, { prefix: "/off-seasons" });
  await app.register(customFieldRoutes, { prefix: "/custom-fields" });
  await app.register(eventRoutes, { prefix: "/events" });
  await app.register(visitRoutes, { prefix: "/visits" });
  await app.register(crewRoutes, { prefix: "/crews" });
  await app.register(packageRoutes, { prefix: "/packages" });
  await app.register(serviceTypeRoutes, { prefix: "/service-types" });
  await app.register(productRoutes, { prefix: "/products" });
  await app.register(chemicalRecordRoutes, { prefix: "/chemical-records" });
  await app.register(productLabelViewRoutes, { prefix: "/product-labels/view" });
  await app.register(lawnPictureRoutes, { prefix: "/lawn-picture" });
  await app.register(fieldNoteRoutes, { prefix: "/field-notes" });
  await app.register(closeoutRoutes, { prefix: "/closeout" });
  await app.register(reportRoutes, { prefix: "/reports" });
  await app.register(propertyPhotoRoutes, { prefix: "/property-photos" });
  await app.register(lawnPictureViewRoutes, { prefix: "/public/lawn" });
  await app.register(productLabelRoutes, { prefix: "/product-labels" });
  await app.register(chemicalTrackingRoutes, { prefix: "/chemical-tracking" });
  await app.register(invoiceRoutes, { prefix: "/invoices" });
  await app.register(invoiceLayoutRoutes, { prefix: "/invoice-layout" });
  await app.register(creditRoutes, { prefix: "/credits" });
  await app.register(prepaymentRoutes, { prefix: "/prepayments" });
  await app.register(paymentRoutes, { prefix: "/payments" });
  await app.register(statementRoutes, { prefix: "/statements" });
  await app.register(levelBillingRoutes, { prefix: "/level-billing" });
  await app.register(estimateTemplateRoutes, { prefix: "/estimate-templates" });
  await app.register(estimateLayoutRoutes, { prefix: "/estimate-layouts" });
  await app.register(prepayOfferRoutes, { prefix: "/prepay-offers" });
  await app.register(stripeSettingsRoutes, { prefix: "/stripe" });
  // Public, but checked against the company's Stripe signing secret.
  await app.register(stripeWebhookRoutes, { prefix: "/stripe" });
  // Public: the customer portal (its own sign-in) and invoice pay links.
  await app.register(portalRoutes, { prefix: "/portal" });
  await app.register(payLinkRoutes, { prefix: "/pay" });
  await app.register(prepayLinkRoutes, { prefix: "/prepay" });
}

/** Moving servers: MAINTENANCE=on makes Crewdesk read-only for the few minutes the move takes. */
export const maintenanceOn = () => /^(on|true|1|yes)$/i.test(process.env.MAINTENANCE ?? "");
export const MAINTENANCE_MESSAGE = "Crewdesk is moving to a new server and is read-only for a few minutes. Anything you can't save now, try again shortly; the phone app keeps it and sends it by itself.";
