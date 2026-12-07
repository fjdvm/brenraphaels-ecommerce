-- Rate limiting: one row per key (session, IP or AI user) and fixed window, counted with one atomic upsert.
CREATE TABLE IF NOT EXISTS "api_rate_limits" (
	"key" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "api_rate_limits_key_window_start_pk" PRIMARY KEY("key","window_start")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "api_rate_limits_window_start_idx" ON "api_rate_limits" ("window_start");
