-- Prevent duplicate patient creation when a client retries the same request.
-- The idempotency key is stored in the existing audit request_id field; no
-- patient details or request body are added to audit records.
CREATE UNIQUE INDEX idx_audit_patient_create_idempotency
  ON audit_events (clinic_id, request_id)
  WHERE action = 'patient.created' AND request_id IS NOT NULL;
