import { describe, expect, it } from "vitest";
import {
  DEFAULT_VISIT_MESSAGE_OPTIONS, actionDef, arrivalWindowText, automationHasProperty, automationProblems, cannotTurnOn, mayText, reviewRequestAutomation, reviewSeason, serviceDoneAutomation, systemTemplate,
  usedTags, visitMessageOptions, visitReminderAutomation,
} from "../src";

const E = "11111111-1111-4111-8111-111111111111", T = "22222222-2222-4222-8222-222222222222";

describe("reminders, the service summary and review requests", () => {
  it("the arrival window reads on after \"arriving\": the work order's own window, else the planned route's, else the day", () => {
    expect(arrivalWindowText({ windowStart: "13:00", windowEnd: "15:00" })).toBe("between 1:00 PM and 3:00 PM");
    expect(arrivalWindowText({ windowStart: "08:30", windowEnd: null })).toBe("after 8:30 AM");
    expect(arrivalWindowText({ windowStart: null, windowEnd: "12:00" })).toBe("before 12:00 PM");
    expect(arrivalWindowText({})).toBe("during the day");
    // From a planned arrival: the two hours starting at its hour.
    expect(arrivalWindowText({ plannedMinutes: 10 * 60 + 50 })).toBe("between 10:00 AM and 12:00 PM");
    expect(arrivalWindowText({ plannedMinutes: 11 * 60 + 59 })).toBe("between 11:00 AM and 1:00 PM");
    expect(arrivalWindowText({ plannedMinutes: 0 })).toBe("between 12:00 AM and 2:00 AM");
    expect(arrivalWindowText({ plannedMinutes: 23 * 60 })).toBe("between 11:00 PM and 11:59 PM");
    // The work order's own window wins over the route; a plan that runs past midnight says nothing.
    expect(arrivalWindowText({ windowStart: "13:00", windowEnd: "15:00", plannedMinutes: 600 })).toBe("between 1:00 PM and 3:00 PM");
    expect(arrivalWindowText({ plannedMinutes: 1500 })).toBe("during the day");
    expect(arrivalWindowText({ windowStart: "soon", windowEnd: "" })).toBe("during the day");
  });

  it("the choices start with nothing promised and nothing private shown", () => {
    expect(DEFAULT_VISIT_MESSAGE_OPTIONS).toEqual({ arrivalFromRoute: false, summaryProducts: true, summaryNotes: false, summaryPhotos: true, reviewServiceIds: [] });
    expect(visitMessageOptions(null)).toEqual(DEFAULT_VISIT_MESSAGE_OPTIONS);
    expect(visitMessageOptions({ summaryNotes: true })).toEqual({ ...DEFAULT_VISIT_MESSAGE_OPTIONS, summaryNotes: true });
    expect(reviewSeason("2026-12-07")).toBe("2026");
  });

  it("the three ready-made automations: switched off, sound, and each can be turned off for one property", () => {
    const reminder = visitReminderAutomation({ emailTemplateId: E, textTemplateId: T });
    expect([reminder.kind, reminder.name, reminder.enabled, reminder.trigger.key, reminder.daysBefore, reminder.action.action]).toEqual(["simple", "Service reminder (Crewdesk)", false, "before_visit", 1, "message_customer"]);
    const done = serviceDoneAutomation({ emailTemplateId: E, textTemplateId: T });
    expect([done.name, done.enabled]).toEqual(["Service completed (Crewdesk)", false]);
    expect(done.blocks.map((b) => [b.trigger.key, b.actions.map((x) => [x.action, x.waitMinutes])])).toEqual([["complete_visit", [["message_customer", 0]]]]);
    const review = reviewRequestAutomation({ emailTemplateId: E, textTemplateId: T });
    expect([review.name, review.enabled]).toEqual(["Review request (Crewdesk)", false]);
    expect(review.blocks.map((b) => [b.trigger.key, b.actions.map((x) => [x.action, x.waitMinutes, x.templateId, x.textTemplateId])])).toEqual([["complete_visit", [["request_review", 1440, E, T]]]]);
    for (const a of [reminder, done, review]) {
      expect(automationProblems(a as never)).toEqual([]);
      expect(cannotTurnOn(a as never)).toBeNull();
      expect(automationHasProperty(a as never)).toBe(true);
    }
    // Asking for a review goes by preferred contact, so it holds two templates and waits for texting hours.
    expect(actionDef("request_review")).toMatchObject({ to: "customer", preferred: true });
    expect(mayText("request_review")).toBe(true);
  });

  it("their wording: the reminder says when, the done message links the summary, the review request asks everyone", () => {
    const body = (k: string) => systemTemplate(k)!.body;
    expect(body("visit_reminder_text")).toContain("on {{EVENT_DATE}}, arriving {{EVENT_ARRIVAL_WINDOW}}.");
    expect(usedTags(body("visit_reminder_email"))).toEqual(expect.arrayContaining(["EVENT_DATE", "EVENT_ARRIVAL_WINDOW", "EVENT_PROPERTY_ADDRESS"]));
    expect(body("service_done_text")).toMatch(/See what we did: \{\{SERVICE_SUMMARY_LINK\}\}$/);
    expect(body("service_done_email")).toContain("{{SERVICE_SUMMARY_LINK}}");
    // No "today": a text finished after 6 PM goes the next morning.
    expect([body("service_done_text"), body("service_done_email")].join(" ")).not.toMatch(/\btoday\b/i);
    expect(body("review_request_text")).toContain("{{REVIEW_PAGE}}");
    // Everyone is asked, happy or not (review sites don't allow asking only the happy ones).
    expect([body("review_request_text"), body("review_request_email")].join(" ")).not.toMatch(/if you('re| are) happy|if you were happy|enjoyed/i);
  });
});
