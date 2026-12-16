-- Owner-reviewed staging only. Verify DB identity and counts before execution.
INSERT INTO clinics (clinic_id, name, created_at)
SELECT '6e2effdb-33bd-4a4f-a6ec-64dfeace8061', 'Sita Physiotherapy Clinic - Staging', CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM clinics)
  AND NOT EXISTS (SELECT 1 FROM clinic_staff)
  AND (SELECT count(*) FROM staff_members WHERE active=1 AND role='admin')=1
  AND NOT EXISTS (SELECT 1 FROM staff_access_overrides);

INSERT INTO clinic_staff (clinic_id,email,role,active,created_at,updated_at)
SELECT c.clinic_id,m.email,m.role,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP
FROM clinics c CROSS JOIN staff_members m
WHERE c.clinic_id='6e2effdb-33bd-4a4f-a6ec-64dfeace8061'
  AND c.name='Sita Physiotherapy Clinic - Staging' AND c.archived_at IS NULL
  AND m.role='admin' AND m.active=1
  AND (SELECT count(*) FROM clinics)=1
  AND (SELECT count(*) FROM staff_members WHERE active=1 AND role='admin')=1
  AND NOT EXISTS (SELECT 1 FROM staff_access_overrides)
  AND NOT EXISTS (SELECT 1 FROM clinic_staff);
