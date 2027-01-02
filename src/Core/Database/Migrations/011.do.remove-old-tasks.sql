DO $$
BEGIN
    IF to_regclass('public.task_definitions') IS NOT NULL THEN
        DELETE FROM public.task_definitions WHERE task IN ('refresh_all', 'graveyard_osu_archive', 'download_missing_ranked');
    END IF;
END $$;