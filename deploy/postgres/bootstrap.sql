create role av_migrate login;
create role av_windows login;
create role av_macos login;
create database av_trial owner av_migrate;
create database av_restore owner av_migrate;
alter database anytype_view owner to av_migrate;
revoke all on database anytype_view, av_trial, av_restore from public;
grant connect on database anytype_view, av_trial to av_windows, av_macos;
