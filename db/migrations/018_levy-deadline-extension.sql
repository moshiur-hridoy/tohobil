-- Up Migration
-- 018: The cashier can move a levy's last date later. Dues are immutable, so the date is not edited:
-- an append-only `due_extensions` row says "this due is now payable until X", and the newest row for a
-- due wins. `v_due_status` reads the extended date, so overdue, warning counts and every screen that
-- reads the view follow it. A late fine is never raised for a levy (the fine job only looks at monthly
-- dues), so extending a levy only changes when it counts as overdue.

CREATE TABLE due_extensions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  due_id uuid NOT NULL REFERENCES dues,
  new_due_date date NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) >= 3),
  created_by uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX due_extensions_due ON due_extensions (due_id, created_at DESC, id DESC);

CREATE TRIGGER no_mutation_due_extensions BEFORE UPDATE OR DELETE ON due_extensions
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE OR REPLACE VIEW v_due_status AS
WITH alloc AS (
  SELECT
    pa.due_id,
    SUM(pa.amount_paisa) AS allocated_paisa,
    MAX((p.paid_at AT TIME ZONE 'Asia/Dhaka')::date) FILTER (WHERE pa.amount_paisa > 0 AND p.status = 'confirmed') AS last_paid_on
  FROM payment_allocations pa
  JOIN payments p ON p.id = pa.payment_id
  WHERE pa.due_id IS NOT NULL
  GROUP BY pa.due_id
),
base AS (
  SELECT
    d.id,
    d.member_id,
    d.period,
    d.kind,
    d.shares_snapshot,
    -- The newest extension, if any, is the date the due is payable until.
    COALESCE(x.new_due_date, d.due_date) AS due_date,
    COALESCE(al.allocated_paisa, 0) AS allocated,
    al.last_paid_on,
    -- A cancelled due is closed at what was paid on it.
    CASE WHEN c.due_id IS NOT NULL THEN COALESCE(al.allocated_paisa, 0)::bigint ELSE d.amount_paisa END AS owed
  FROM dues d
  LEFT JOIN alloc al ON al.due_id = d.id
  LEFT JOIN due_cancellations c ON c.due_id = d.id
  LEFT JOIN LATERAL (
    SELECT e.new_due_date FROM due_extensions e WHERE e.due_id = d.id ORDER BY e.created_at DESC, e.id DESC LIMIT 1
  ) x ON true
  WHERE c.due_id IS NULL OR COALESCE(al.allocated_paisa, 0) > 0
)
SELECT
  b.id AS due_id,
  b.member_id,
  b.period,
  b.kind,
  b.shares_snapshot,
  b.owed AS amount_paisa,
  b.due_date,
  b.allocated AS allocated_paisa,
  b.owed - b.allocated AS outstanding_paisa,
  CASE
    WHEN b.owed - b.allocated <= 0
      THEN CASE WHEN b.last_paid_on > b.due_date THEN 'paid_late' ELSE 'paid' END
    WHEN today_dhaka() > b.due_date THEN 'overdue'
    WHEN b.allocated > 0 THEN 'partial'
    ELSE 'unpaid'
  END AS status
FROM base b;

DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'barakah_app') THEN
    GRANT SELECT, INSERT ON due_extensions TO barakah_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'barakah_readonly') THEN
    GRANT SELECT ON due_extensions TO barakah_readonly;
  END IF;
END
$grants$;

-- Down Migration
-- Back to the view of 004; extended dates return to what the dues say.
CREATE OR REPLACE VIEW v_due_status AS
WITH alloc AS (
  SELECT
    pa.due_id,
    SUM(pa.amount_paisa) AS allocated_paisa,
    MAX((p.paid_at AT TIME ZONE 'Asia/Dhaka')::date) FILTER (WHERE pa.amount_paisa > 0 AND p.status = 'confirmed') AS last_paid_on
  FROM payment_allocations pa
  JOIN payments p ON p.id = pa.payment_id
  WHERE pa.due_id IS NOT NULL
  GROUP BY pa.due_id
),
base AS (
  SELECT
    d.*,
    COALESCE(al.allocated_paisa, 0) AS allocated,
    al.last_paid_on,
    CASE WHEN c.due_id IS NOT NULL THEN COALESCE(al.allocated_paisa, 0)::bigint ELSE d.amount_paisa END AS owed
  FROM dues d
  LEFT JOIN alloc al ON al.due_id = d.id
  LEFT JOIN due_cancellations c ON c.due_id = d.id
  WHERE c.due_id IS NULL OR COALESCE(al.allocated_paisa, 0) > 0
)
SELECT
  b.id AS due_id,
  b.member_id,
  b.period,
  b.kind,
  b.shares_snapshot,
  b.owed AS amount_paisa,
  b.due_date,
  b.allocated AS allocated_paisa,
  b.owed - b.allocated AS outstanding_paisa,
  CASE
    WHEN b.owed - b.allocated <= 0
      THEN CASE WHEN b.last_paid_on > b.due_date THEN 'paid_late' ELSE 'paid' END
    WHEN today_dhaka() > b.due_date THEN 'overdue'
    WHEN b.allocated > 0 THEN 'partial'
    ELSE 'unpaid'
  END AS status
FROM base b;

DROP TABLE due_extensions;
