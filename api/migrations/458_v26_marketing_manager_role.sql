-- 30 Nov 2026: «مسئول تسويق» (marketing_manager) was added to the code on 29 Nov and the column that holds an employee's job did not know it, so nobody could be given it.
--
-- Rollback (nobody must hold the role): the same MODIFY without 'MARKETING_MANAGER'.

ALTER TABLE staff
  MODIFY COLUMN role ENUM('INSTRUCTOR','TRAINER','EXPERT','SALES','MANAGER','ADMIN','SUPPORT','RECEPTION_DAQQI',
    'COLLECTION','ACCOUNTANT','CONSULTANT','OTHER','ONLINE_MANAGER','DAQQI_MANAGER','SALES_COLLECTION_MANAGER','HR',
    'TAGAMOA_MANAGER','RECEPTION_TAGAMOA','MARKETING_MANAGER') NOT NULL;
