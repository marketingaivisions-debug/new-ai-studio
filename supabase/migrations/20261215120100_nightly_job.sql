-- Runs the nightly copy and clean-up at 02:00 UTC.
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('studio-nightly', '0 2 * * *', $$select public.app_nightly()$$);
