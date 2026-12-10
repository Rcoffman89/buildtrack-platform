-- Undoes 0025_client_name.sql: the Settings page can no longer save a client's name (it shows
-- a message saying the script is needed). Client names stay as they were last saved. Nothing
-- is deleted.

begin;

revoke update (name) on organizations from authenticated;
alter table organizations drop constraint if exists organizations_name_check;

commit;
