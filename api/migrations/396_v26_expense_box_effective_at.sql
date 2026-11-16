-- 16 Nov 2026, the owner: a box given to an OLD expense (the screen «مصروفات من غير خزنة») takes the expense out of that box from the expense's own day, not from the day it was assigned.
-- NULL for every expense recorded the usual way (its box counts from created_at, as before); set to the expense's date only by that screen.
ALTER TABLE expenses ADD COLUMN box_effective_at DATETIME NULL DEFAULT NULL;
