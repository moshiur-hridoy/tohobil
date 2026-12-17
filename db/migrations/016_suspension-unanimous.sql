-- Up Migration
-- 016: suspending a member needs every other member's yes (owner decision, ASSUMPTIONS 154;
-- constitution 2.4). The member concerned does not vote. A proposal copies its policy when it
-- opens, so a vote already running keeps its threshold. Data only.
UPDATE proposal_policies SET threshold_kind = 'unanimous' WHERE type = 'suspension';

-- Down Migration
UPDATE proposal_policies SET threshold_kind = 'majority' WHERE type = 'suspension';
