local _, Bosses = ...

-- Russian interface strings for Spoken Bosses.
--
-- Keyed exactly as in Locale/enUS.lua; anything missing falls back to English.

local L = Bosses.L

if not Spoken:InterfaceIn("ruRU") then
	return
end
L.COMPENDIUM_BOSSES = "Боссы"
L.BOSSES_SEARCH = "Поиск боссов"
L.BOSSES_NONE = "Ничего не найдено."
L.BOSSES_FOUND_ONLY = "Только найденные"
L.BOSSES_UNFOUND_ONLY = "Только ненайденные"
L.BOSSES_FOUND_FMT = "Найдено %1$d из %2$d"
L.BOSS_IN_FMT = "Расположение: %1$s"
L.BOSS_NOT_FOUND = "Вы ещё не встречали этого босса. Сразитесь с ним в подземелье или рейде, чтобы прочитать его историю здесь."
L.GROUP_LANDS = "Другие земли"
L.OPT_PAGE_TITLE = "Боссы"
L.OPT_RESET_PAGE_CONFIRM = "Вернуть все настройки раздела «Боссы» к значениям по умолчанию?"
L.OPT_FORGET_STORIES = "Забыть показанные истории"
L.OPT_FORGET_STORIES_DONE_FMT = "Забыто историй: %1$d. Они будут показаны снова."
L.OPT_DOWNLOAD_ADDRESS = "Скопируйте этот адрес в браузер, чтобы скачать пакет озвучки."
L.PART_ABOUT = "История босса в окне рассказчика, когда вы убиваете его."
