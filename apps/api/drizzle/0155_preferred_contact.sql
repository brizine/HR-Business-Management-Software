ALTER TABLE "customers" ADD COLUMN "preferred_contact" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
-- The ready-made "Failed payment" sequence: where its first step is still "Email Customer" with Crewdesk's own
-- failed-payment email, it becomes "Message Customer (Preferred Contact)" with that email and Crewdesk's own
-- failed-payment text, so each customer hears by their preferred contact. One that was changed is left alone.
UPDATE "automations" a
SET "def" = jsonb_set(jsonb_set(a."def", '{blocks,0,actions,0,action}', '"message_customer"'), '{blocks,0,actions,0,textTemplateId}', to_jsonb(t."id"::text)),
    "description" = CASE WHEN a."description" = 'When a payment is declined: emails the customer a link to pay or update their card, tries the payment again after 3 days and after 7 days, then makes a to-do for the office. It stops when the invoice is paid.'
      THEN 'When a payment is declined: sends the customer a link to pay or update their card, by their preferred contact (a text, an email or both), tries the payment again after 3 days and after 7 days, then makes a to-do for the office. It stops when the invoice is paid.'
      ELSE a."description" END
FROM "templates" e, "templates" t
WHERE a."system_key" = 'failed_payment'
  AND e."company_id" = a."company_id" AND e."system_key" = 'payment_failed_email'
  AND t."company_id" = a."company_id" AND t."system_key" = 'payment_failed_text'
  AND a."def" #>> '{blocks,0,actions,0,action}' = 'email_customer'
  AND a."def" #>> '{blocks,0,actions,0,templateId}' = e."id"::text;
