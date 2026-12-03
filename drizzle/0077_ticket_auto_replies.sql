-- AI auto-replies in Conversations (fjdvm/epic-crms#881). One row per Customer Message answered, so a retry never
-- answers twice. The reply itself is a ticket_messages row with sender 'assistant'.
CREATE TABLE "ticket_auto_replies" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
	"ticket_id" integer NOT NULL REFERENCES "tickets"("id") ON DELETE cascade,
	"customer_message_id" integer NOT NULL UNIQUE REFERENCES "ticket_messages"("id") ON DELETE cascade,
	"message_id" integer REFERENCES "ticket_messages"("id") ON DELETE set null,
	"customer_id" text NOT NULL,
	"trigger" text NOT NULL,
	"outcome" text NOT NULL,
	"reason" text,
	"sent_to_model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX "ticket_auto_replies_ticket_idx" ON "ticket_auto_replies" ("ticket_id", "id");--> statement-breakpoint
CREATE INDEX "ticket_auto_replies_customer_idx" ON "ticket_auto_replies" ("customer_id", "created_at");--> statement-breakpoint
-- The Customer is told about an AI reply just as about a Staff reply.
CREATE OR REPLACE FUNCTION public.record_customer_ticket_reply() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.sender IN ('staff', 'assistant') AND NOT NEW.internal THEN
    INSERT INTO public.customer_notifications
      (idempotency_key, order_id, customer_id, type, title, body, link)
    SELECT 'ticket.reply:' || NEW.id, t.order_id, t.customer_id, 'ticket.reply',
      'New reply on Ticket TKT-' || t.id,
      CASE WHEN NEW.sender = 'assistant' THEN 'Our AI assistant replied to your Ticket: '
        ELSE 'Staff replied to your Ticket: ' END || t.subject,
      '/support/' || t.id
    FROM public.tickets t WHERE t.id = NEW.ticket_id
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
