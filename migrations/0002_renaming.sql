-- The latest rename asked for. Only that one may finish, however long an earlier copy takes.
ALTER TABLE files ADD COLUMN renaming TEXT;
