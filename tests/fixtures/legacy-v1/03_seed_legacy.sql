-- TEST FIXTURE: the shape of the LIVE databases before the v2 reseed.
-- 10 drugs, 9 documented pairs with their DDInter severities, 4 synthetic patients with their prescriptions.
-- No ddi_mechanisms rows are included (nothing derived from MecDDI belongs in this repository), no enzyme data.
-- The schema files next to this one (01, 02, 05) are the pre-v2 versions: no patients.primary_doctor, no
-- ddi_pairs.note, no audit_log. tests/support/legacy-stack.ts builds a throw-away database from them.
INSERT INTO drugs (drug_id, canonical_name, therapeutic_class) VALUES
(1, 'warfarin', 'Anticoagulants'), (2, 'aspirin', 'Platelet Aggregation Inhibitors'), (3, 'ibuprofen', 'Anti-Inflammatory Agents, Non-Steroidal'),
(4, 'amiodarone', 'Anti-Arrhythmia Agents'), (5, 'simvastatin', 'Anticholesteremic Agents'), (6, 'clarithromycin', 'Anti-Bacterial Agents'),
(7, 'metoprolol', 'Adrenergic beta-Antagonists'), (8, 'lisinopril', 'Angiotensin-Converting Enzyme Inhibitors'),
(9, 'fluoxetine', 'Serotonin Uptake Inhibitors'), (10, 'tramadol', 'Analgesics, Opioid');
SELECT setval('drugs_drug_id_seq', (SELECT MAX(drug_id) FROM drugs));

INSERT INTO ddi_pairs (pair_id, drug_a_id, drug_b_id) VALUES
(1001, 1, 2), (1002, 1, 3), (1003, 1, 4), (1004, 4, 5), (1005, 5, 6), (1006, 4, 7), (1007, 2, 8), (1008, 9, 10), (1009, 7, 9);
SELECT setval('ddi_pairs_pair_id_seq', (SELECT MAX(pair_id) FROM ddi_pairs));

INSERT INTO ddi_severities (pair_id, severity_level, source_dataset, source_atc_codes) VALUES
(1001, 'Major', 'DDInter', 'B,N'), (1002, 'Major', 'DDInter', 'B,M'), (1003, 'Major', 'DDInter', 'B,C'),
(1004, 'Major', 'DDInter', 'C'), (1005, 'Major', 'DDInter', 'C,J'), (1006, 'Moderate', 'DDInter', 'C'),
(1007, 'Moderate', 'DDInter', 'B,C'), (1008, 'Major', 'DDInter', 'N'), (1009, 'Moderate', 'DDInter', 'C,N');

INSERT INTO patients (patient_id, mrn, full_name, gender, date_of_birth, primary_condition, is_synthetic) VALUES
(1, 'SYN-PAT-1001', 'Robert Vance', 'Male', '1958-03-14', 'Atrial Fibrillation & Hyperlipidemia', TRUE),
(2, 'SYN-PAT-1002', 'Eleanor Wright', 'Female', '1964-07-22', 'Osteoarthritis & Major Depressive Disorder', TRUE),
(3, 'SYN-PAT-1003', 'Marcus Chen', 'Male', '1972-11-05', 'Hypertension & Coronary Artery Disease', TRUE),
(4, 'SYN-PAT-1004', 'Sarah Jenkins', 'Female', '1980-09-18', 'Hypercholesterolemia & Acute Infection', TRUE);
SELECT setval('patients_patient_id_seq', (SELECT MAX(patient_id) FROM patients));

INSERT INTO prescriptions (patient_id, drug_id, dosage, frequency, status, prescribed_by, start_date) VALUES
(1, 1, '5mg', 'Once daily in evening', 'ACTIVE', 'dr_sharma', '2026-01-15'),
(1, 4, '200mg', 'Once daily', 'ACTIVE', 'dr_sharma', '2026-02-01'),
(1, 5, '40mg', 'Once daily at bedtime', 'ACTIVE', 'dr_sharma', '2026-02-10'),
(2, 9, '20mg', 'Once daily in morning', 'ACTIVE', 'dr_sharma', '2026-03-01'),
(2, 10, '50mg', 'Every 6 hours as needed for severe pain', 'ACTIVE', 'dr_sharma', '2026-03-15'),
(2, 3, '400mg', 'Twice daily with food', 'ACTIVE', 'dr_sharma', '2026-04-01'),
(3, 8, '10mg', 'Once daily', 'ACTIVE', 'dr_sharma', '2026-01-10'),
(3, 7, '50mg', 'Once daily', 'ACTIVE', 'dr_sharma', '2026-01-10'),
(3, 2, '81mg', 'Once daily', 'ACTIVE', 'dr_sharma', '2026-01-10'),
(4, 5, '20mg', 'Once daily', 'ACTIVE', 'dr_sharma', '2026-04-10'),
(4, 6, '500mg', 'Twice daily for 10 days', 'ACTIVE', 'dr_sharma', '2026-04-12');
SELECT setval('prescriptions_prescription_id_seq', (SELECT MAX(prescription_id) FROM prescriptions));
