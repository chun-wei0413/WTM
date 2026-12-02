-- V14 ran on existing libraries. Only its derived preview metadata is retired.
DROP INDEX meme_thumbnail_pending;
ALTER TABLE meme_template
    DROP COLUMN thumbnail_key,
    DROP COLUMN thumbnail_claim_token,
    DROP COLUMN thumbnail_available_at;
