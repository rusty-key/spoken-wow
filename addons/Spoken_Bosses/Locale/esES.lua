local _, Bosses = ...

-- Spanish interface strings for Spoken Bosses.
--
-- Keyed exactly as in Locale/enUS.lua; anything missing falls back to English.

local L = Bosses.L

-- esMX shares this file: nothing in these strings varies by region.
if not Spoken:InterfaceIn("esES", "esMX") then
	return
end
L.COMPENDIUM_BOSSES = "Jefes"
L.BOSSES_SEARCH = "Buscar jefes"
L.BOSSES_NONE = "No hay coincidencias."
L.BOSSES_FOUND_ONLY = "Solo encontrados"
L.BOSSES_UNFOUND_ONLY = "Solo sin encontrar"
L.BOSSES_FOUND_FMT = "%1$d de %2$d encontrados"
L.BOSS_IN_FMT = "Ubicación: %1$s"
L.BOSS_NOT_FOUND = "Aún no te has enfrentado a este jefe. Enfréntate a él en su mazmorra o banda para leer su historia aquí."
L.GROUP_LANDS = "Otras tierras"
L.OPT_PAGE_TITLE = "Jefes"
L.OPT_RESET_PAGE_CONFIRM = "¿Restablecer todos los ajustes de Jefes a su valor predeterminado?"
L.OPT_FORGET_STORIES = "Olvidar historias mostradas"
L.OPT_FORGET_STORIES_DONE_FMT = "Historias olvidadas: %1$d. Se volverán a mostrar."
L.OPT_DOWNLOAD_ADDRESS = "Copia esta dirección en tu navegador para descargar el paquete de voces."
L.PART_ABOUT = "La historia de un jefe, en el narrador, al derrotarlo."
