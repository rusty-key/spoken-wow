-- Inserts no longer name this column, and the previous release still reads it.
alter table "generation_setting" alter column "seedStrategy" set default 'none';
alter table "generation_setting_locale" alter column "seedStrategy" set default 'none';
