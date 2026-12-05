-- 5 Dec 2026: «حساب لموظف يكون مبيعات وتحصيل مع بعض» (the owner, for Shahenda). The combined job (constants/permissions.js ROLES.SALES_COLLECTION) needs a place
-- in the column that holds an employee's job.
--
-- Rollback (nobody must hold the role): the same MODIFY without 'SALES_COLLECTION'.

ALTER TABLE staff
  MODIFY COLUMN role ENUM('INSTRUCTOR','TRAINER','EXPERT','SALES','MANAGER','ADMIN','SUPPORT','RECEPTION_DAQQI',
    'COLLECTION','ACCOUNTANT','CONSULTANT','OTHER','ONLINE_MANAGER','DAQQI_MANAGER','SALES_COLLECTION_MANAGER','HR',
    'TAGAMOA_MANAGER','RECEPTION_TAGAMOA','MARKETING_MANAGER','SALES_COLLECTION') NOT NULL;
