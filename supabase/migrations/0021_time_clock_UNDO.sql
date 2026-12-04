-- UNDO for 0021_time_clock.sql. Only run this if the time clock was set up by mistake and
-- nothing in it needs keeping: it removes every helper, shift and setting the time clock holds.
-- Check first with: select count(*) from time_entries;  (anything above 0 is real pay history)

drop table if exists time_clock_report_log;
drop table if exists time_clock_settings;
drop table if exists time_entries;
drop table if exists crew_members;
drop function if exists time_entries_keep_original();
