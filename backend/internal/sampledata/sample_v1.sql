-- Every inserted row explicitly belongs to the selected workspace. Relationships
-- use only IDs returned by these inserts, even when existing names match.
WITH payer_data (code, name, in_network) AS (
    VALUES
        ('SAMPLE-PAYER-01', 'Sample Horizon Health', TRUE),
        ('SAMPLE-PAYER-02', 'Sample Cedar Benefits', TRUE),
        ('SAMPLE-PAYER-03', 'Sample Meadow Insurance', FALSE),
        ('SAMPLE-PAYER-04', 'Sample Summit Health Plan', TRUE),
        ('SAMPLE-PAYER-05', 'Sample Harbor Coverage', FALSE)
), inserted_payers AS (
    INSERT INTO payers (workspace_id, payer_name, payer_id, in_network,
                        billing_method, insurance_type, is_active, is_sample)
    SELECT $1::uuid, name, code, in_network, 'external', 'group_health_plan', TRUE, TRUE
    FROM payer_data
    RETURNING id, payer_id
), patient_data (number, first_name, last_name, dob, sex) AS (
    VALUES
        (1, 'Avery', 'Bennett', DATE '1988-04-12', 'female'),
        (2, 'Jordan', 'Ellis', DATE '1976-09-23', 'male'),
        (3, 'Morgan', 'Reed', DATE '1995-02-08', 'female'),
        (4, 'Casey', 'Brooks', DATE '1982-07-19', 'male'),
        (5, 'Riley', 'Parker', DATE '2001-11-05', 'female'),
        (6, 'Taylor', 'Hayes', DATE '1968-01-30', 'male'),
        (7, 'Quinn', 'Foster', DATE '1992-06-14', 'female'),
        (8, 'Cameron', 'Blake', DATE '1985-12-02', 'male'),
        (9, 'Skyler', 'Lane', DATE '1979-03-27', 'female'),
        (10, 'Drew', 'Sullivan', DATE '1998-08-16', 'male'),
        (11, 'Emerson', 'Wells', DATE '1990-05-21', 'female'),
        (12, 'Hayden', 'Cole', DATE '1972-10-09', 'male'),
        (13, 'Rowan', 'Grant', DATE '2003-04-03', 'female'),
        (14, 'Finley', 'Ross', DATE '1987-09-11', 'male'),
        (15, 'Alex', 'Morris', DATE '1996-12-18', 'female')
), prepared_patients AS (
    SELECT *, 'sample.patient' || LPAD(number::text, 2, '0') || '@example.test' AS email,
           'SAMPLE-PAYER-' || LPAD((((number - 1) % 5) + 1)::text, 2, '0') AS payer_code
    FROM patient_data
), inserted_patients AS (
    INSERT INTO patients (workspace_id, first_name, last_name, date_of_birth,
                          administrative_sex, account_number, email,
                          patient_comments, is_sample)
    SELECT $1::uuid, first_name, last_name || ' (Sample)', dob, INITCAP(sex),
           'SAMPLE-' || gen_random_uuid()::text, email,
           'Fictional sample patient for training. Editable; do not use for real care or claims.', TRUE
    FROM prepared_patients
    RETURNING id, first_name, last_name, date_of_birth, administrative_sex, email
)
INSERT INTO insurance_policies (
    workspace_id, patient_id, payer_id, priority, member_id, policy_group,
    plan_name, policy_comments, coverage_start, copay, deductible,
    relationship_to_policy_holder, policy_holder_first_name,
    policy_holder_last_name, policy_holder_date_of_birth, policy_holder_sex,
    is_active, is_sample
)
SELECT $1::uuid, p.id, payer.id, 'primary',
       'SAMPLE-MEMBER-' || LPAD(d.number::text, 3, '0'), 'SAMPLE-GROUP',
       'Sample Training Plan', 'Fictional training policy; no real insurance coverage.',
       DATE '2020-01-01', 20.00, 500.00,
       'self', p.first_name, p.last_name, p.date_of_birth, LOWER(p.administrative_sex),
       TRUE, TRUE
FROM inserted_patients p
JOIN prepared_patients d ON d.email = p.email
JOIN inserted_payers payer ON payer.payer_id = d.payer_code;
