-- 002 add real-world calendar and mail fields with sandbox defaults

ALTER TABLE events ADD COLUMN calendar_id TEXT NOT NULL DEFAULT 'primary';
ALTER TABLE events ADD COLUMN status TEXT NOT NULL DEFAULT 'confirmed';
ALTER TABLE events ADD COLUMN transparency TEXT NOT NULL DEFAULT 'opaque';
ALTER TABLE events ADD COLUMN all_day INTEGER NOT NULL DEFAULT 0;
ALTER TABLE events ADD COLUMN series_id TEXT;
ALTER TABLE events ADD COLUMN organizer TEXT;
ALTER TABLE events ADD COLUMN attendee_responses TEXT NOT NULL DEFAULT '{}';
ALTER TABLE events ADD COLUMN etag TEXT;

ALTER TABLE messages ADD COLUMN provider_id TEXT;
ALTER TABLE messages ADD COLUMN labels TEXT NOT NULL DEFAULT '[]';
ALTER TABLE messages ADD COLUMN message_id_header TEXT;
ALTER TABLE messages ADD COLUMN in_reply_to TEXT;
ALTER TABLE messages ADD COLUMN list_unsubscribe TEXT;
ALTER TABLE messages ADD COLUMN snippet TEXT;
ALTER TABLE messages ADD COLUMN body_text TEXT;
