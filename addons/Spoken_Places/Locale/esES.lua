-- esES. Spanish interface strings for Spoken Places.
--
-- Every key in Locale/enUS.lua belongs here, with the same positional format
-- arguments (%1$s) in whatever order this language needs them. Anything missing
-- falls back to English at runtime, and the shortfall is what keeps this language
-- out of the switcher -- see tools/locale/build-languages.mjs.

local _, SpokenPlaces = ...

-- esMX shares this file: nothing in these strings varies by region. Both codes
-- register the same table, so check-strings.mjs (which reads one file per code)
-- reports esMX as untranslated -- that report is about files, not runtime.
if not Spoken:InterfaceIn("esES", "esMX") then
	return
end

local L = {}

L.OPT_SECTION_MAP = "Historias"
L.OPT_MAP_PANEL = "Historia junto al mapa"
L.OPT_PICTURES = "Mostrar imágenes"
L.OPT_MAP_HIGHLIGHT = "Resaltado de áreas"
L.OPT_PANEL_WIDTH = "Ancho de la historia"
L.OPT_PLAY_BUTTON = "Leer historias en voz alta"
L.OPT_AUTOPLAY = "Leer automáticamente"
L.OPT_AUTOPLAY_SUB = "Incluir áreas más pequeñas"
L.OPT_AUTOPLAY_OFTEN = "Leer cada lugar"
L.OPT_OFTEN_DISCOVERED = "Solo al descubrirlo"
L.OPT_OFTEN_ONCE = "Una vez"
L.OPT_OFTEN_1D = "Una vez al día"
L.OPT_OFTEN_1W = "Una vez a la semana"
L.OPT_OFTEN_1MO = "Una vez al mes"
L.OPT_AUTOPLAY_COMBAT = "Detener al entrar en combate"
L.OPT_SHARE_HISTORY = "Compartir entre personajes"
L.OPT_LANG_PROFILE_FMT = "Este perfil lee las historias en %1$s. Escribe /reload para cambiar."
L.OPT_REPORT_PROBLEM = "Informar de un problema"
L.MENU_LORE_WINDOW = "Abrir el Compendio de Azeroth"
L.MENU_ZONE_SETTINGS = "Configuración de Lugares"

L.OPT_REPORT_LINE_ADDRESS = "Copia esta dirección y ábrela en tu navegador para informar de un problema con esta entrada."

L.REPORT_BUTTON = "Informar"
L.IN_ZONE_FMT = "Ubicación: %1$s"
L.DISCOVERED_FMT = "%1$d de %2$d descubiertas"
L.ZONE_COUNT_FMT = "%1$d zonas"
L.ZONE_COUNT_ONE = "1 zona"
L.CONTINENT_COUNT_FMT = "%1$d continentes"
L.CONTINENT_COUNT_ONE = "1 continente"

L.QUEUE_HELD_COMBAT = "Esperando que termine el combate."
L.QUEUE_HELD_CINEMATIC = "Esperando que termine la cinemática."
L.QUEUE_HELD_OFF = "La narración está desactivada."
L.NOT_DISCOVERED = "Aún no has descubierto este lugar. Ve allí para leer su historia."
L.MAP_LORE_FOR_FMT = "historia de %1$s"
L.CMD_HEADING = "comandos (/spokenplaces, o /spp):"
L.CMD_STATUS = "  /spp            -- estado de la zona y el área actuales"
L.CMD_DIAGNOSTICS = "  /spp diagnostics -- Mostrar diagnóstico"
L.CMD_OPTIONS = "  /spp settings   -- la página Lugares de la configuración"
L.CMD_WINDOW = "  /spp window     -- abre el Compendio de Azeroth"
L.CMD_PANEL = "  /spp panel      -- «Historia junto al mapa», activar o desactivar"
L.CMD_PLAY = "  /spp play       -- lee la historia de donde estás"
L.CMD_STOP = "  /spp stop       -- deja de leer"
L.CMD_VOICE = "  /spp voice      -- «Leer historias en voz alta», activar o desactivar"
L.CMD_AUTOPLAY = "  /spp autoplay   -- «Leer automáticamente», activar o desactivar"
L.CMD_AUDIO = "  /spp audio      -- los paquetes de voces instalados"
L.CMD_LANG = "  /spp lang       -- Idioma del texto: lista, o cambia con /spp lang <code> o auto"
L.CMD_FORGET = "  /spp forget     -- Olvidar lugares visitados"


-- Added in the settings, subtitles and Zone Lore release.

-- Settings page: module switch and why a setting is unavailable
L.OPT_PAGE_TITLE = "Lugares"
L.OPT_DEV_DEBUG = "Depuración de Lugares"
L.OPT_DEV_PREVIEW = "Traducciones sin terminar"
L.REASON_VOICE = "Activa «Leer historias en voz alta» para usar esto."
L.REASON_DISCOVERY = "Activa «Leer automáticamente» para usar esto."
L.REASON_MAP_PANEL = "Activa «Historia junto al mapa» para usar esto."

-- Voice packs
L.OPT_DOWNLOAD_ADDRESS = "Copia esta dirección en tu navegador para descargar el paquete de voces."

-- Reading history
L.OPT_FORGET_PLACES = "Olvidar lugares visitados"
L.OPT_FORGET_PLACES_DONE = "Se ha borrado la lista de lugares oídos de este personaje."
L.OPT_FORGET_PLACES_SHARED_DONE = "Se ha borrado la lista de lugares escuchados de esta cuenta."
L.OPT_FORGET_PLACES_CONFIRM = "Olvidarás %d lugares."
L.OPT_FORGET_PLACES_CONFIRM_ONE = "Olvidarás 1 lugar."
L.OPT_FORGET_ZONE = "Olvidar esta zona"
L.OPT_FORGET_ZONE_CONFIRM = "%s: olvidarás %d lugares."
L.OPT_FORGET_ZONE_CONFIRM_ONE = "%s: olvidarás 1 lugar."
L.OPT_FORGET_ZONE_DONE = "%s: se han olvidado los lugares oídos aquí."
L.REASON_ZONE = "Ve a una zona para usar esto."
L.OPT_FORGET = "Olvidar"

-- Fixing a problem

-- Starting over
L.OPT_RESET_PAGE_CONFIRM = "¿Restablecer todos los ajustes de Lugares a su valor predeterminado?"

-- Lore of Azeroth and Zone Lore
L.COMPENDIUM_PLACES = "Lugares"
L.LORE_PANEL_TITLE = "Historia del lugar"
L.BOSS_LORE_TITLE = "Historia del jefe"
L.MAP_PANEL_EXPAND = "Mostrar historia del lugar"
L.PANEL_SHOWN = "Historia junto al mapa: activada"
L.PANEL_HIDDEN = "Historia junto al mapa: desactivada"
L.LORE_SEARCH = "Buscar lugares"
L.LORE_DISCOVERED_ONLY = "Solo descubiertas"
L.LORE_UNDISCOVERED_ONLY = "Solo sin descubrir"
L.LORE_VOICED_ONLY = "Solo con voz"
L.LORE_SEARCH_NONE = "No hay coincidencias."
L.OTHER_LANDS = "Otras tierras"
L.BATTLEGROUNDS = "Campos de batalla"
L.DUNGEONS = "Mazmorras y bandas"

L.OPEN_IN_COMPENDIUM = "Abrir en el Compendio de Azeroth"

SpokenPlaces:RegisterStrings("esES", L)
SpokenPlaces:RegisterStrings("esMX", L)
