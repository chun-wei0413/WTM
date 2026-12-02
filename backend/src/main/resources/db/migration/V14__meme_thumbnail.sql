-- Thumbnails are derived from the originals. A lease lets a restarted worker pick up unfinished work.
ALTER TABLE meme_template
    ADD COLUMN thumbnail_key TEXT,
    ADD COLUMN thumbnail_claim_token UUID,
    ADD COLUMN thumbnail_available_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE INDEX meme_thumbnail_pending
    ON meme_template (thumbnail_available_at, created_at, id)
    WHERE thumbnail_key IS NULL AND status IN ('DRAFT', 'APPROVED');
