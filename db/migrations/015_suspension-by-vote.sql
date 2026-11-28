-- Up Migration
-- 015: nobody is suspended automatically any more (owner decision, ASSUMPTIONS 140): after the final
-- notice the system only drafts a suspension proposal for the members to vote on. The rule stays, so a
-- rule-change vote can switch it back. Data only.
INSERT INTO rules (key, value, valid_from, clause_ref)
VALUES ('auto_suspend', 'false', '2026-11-01', '2.4')
ON CONFLICT (key, valid_from) DO NOTHING;
