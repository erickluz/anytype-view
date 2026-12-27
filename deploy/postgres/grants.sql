grant usage on schema public to av_windows, av_macos;
grant select on daily_snapshot, snapshot_object, activity_day, study_pause_note to av_windows, av_macos;
grant insert on sync_run, daily_snapshot, snapshot_object, activity_day, study_pause_note to av_windows, av_macos;
grant delete on daily_snapshot, snapshot_object, study_pause_note to av_windows, av_macos;
grant update on activity_day, study_pause_note to av_windows, av_macos;
