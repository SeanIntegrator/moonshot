-- Signup + login treat an active admin email as globally unique (one café).
-- UNIQUE (cafe_id, email) still allows two cafés for the same inbox when
-- concurrent POSTs /admin/onboarding/register both pass the pre-insert SELECT;
-- login then 401s because it requires exactly one active row.
-- Keep the oldest active row so an already-split inbox can sign in again.

WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY lower(trim(email))
      ORDER BY created_at ASC, id ASC
    ) AS rn
  FROM admin_users
  WHERE is_active = TRUE
)
UPDATE admin_users
SET is_active = FALSE,
    updated_at = NOW()
WHERE id IN (SELECT id FROM ranked WHERE rn > 1);

CREATE UNIQUE INDEX IF NOT EXISTS admin_users_active_email_lower
  ON admin_users (lower(trim(email)))
  WHERE is_active = TRUE;
