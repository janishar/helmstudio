-- +goose Up
-- Export's Save to (API 1.170, plan 82 section 9; contracts/README.md "Timeline: Save to"): gallery (a take, as before)
-- or download (the take is made already deleted, the job hands back a signed url). Null for older rows and other kinds.
ALTER TABLE media_jobs ADD COLUMN save text CHECK (save IN ('gallery', 'download'));

-- +goose Down
ALTER TABLE media_jobs DROP COLUMN save;
