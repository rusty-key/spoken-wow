-- ptBR. Brazilian Portuguese interface strings for Spoken Places.
--
-- Every key in Locale/enUS.lua belongs here, with the same positional format
-- arguments (%1$s) in whatever order this language needs them. Anything missing
-- falls back to English at runtime, and the shortfall is what keeps this language
-- out of the switcher -- see tools/locale/build-languages.mjs.

local _, SpokenPlaces = ...

if not Spoken:InterfaceIn("ptBR") then
	return
end

local L = {}

L.OPT_SECTION_MAP = "Histórias"
L.OPT_MAP_PANEL = "História ao lado do mapa"
L.OPT_PICTURES = "Mostrar imagens"
L.OPT_MAP_HIGHLIGHT = "Destaque de áreas"
L.OPT_PANEL_WIDTH = "Largura da história"
L.OPT_PLAY_BUTTON = "Ler histórias em voz alta"
L.OPT_AUTOPLAY = "Ler automaticamente"
L.OPT_AUTOPLAY_SUB = "Incluir áreas menores"
L.OPT_AUTOPLAY_OFTEN = "Ler cada lugar"
L.OPT_OFTEN_DISCOVERED = "Só ao descobrir"
L.OPT_OFTEN_ONCE = "Uma vez"
L.OPT_OFTEN_1D = "Uma vez por dia"
L.OPT_OFTEN_1W = "Uma vez por semana"
L.OPT_OFTEN_1MO = "Uma vez por mês"
L.OPT_AUTOPLAY_COMBAT = "Parar ao entrar em combate"
L.OPT_SHARE_HISTORY = "Compartilhar com personagens"
L.OPT_LANG_PROFILE_FMT = "Este perfil lê as histórias em %1$s. Digite /reload para trocar."
L.OPT_REPORT_PROBLEM = "Informar um problema"
L.MENU_LORE_WINDOW = "Abrir o Compêndio de Azeroth"
L.MENU_ZONE_SETTINGS = "Configurações de Lugares"

L.OPT_REPORT_LINE_ADDRESS = "Copie este endereço e abra-o no navegador para informar um problema com esta entrada."

L.REPORT_BUTTON = "Informar"
L.IN_ZONE_FMT = "Local: %1$s"
L.DISCOVERED_FMT = "%1$d de %2$d descobertas"
L.ZONE_COUNT_FMT = "%1$d zonas"
L.ZONE_COUNT_ONE = "1 zona"
L.CONTINENT_COUNT_FMT = "%1$d continentes"
L.CONTINENT_COUNT_ONE = "1 continente"

L.QUEUE_HELD_COMBAT = "Aguardando o fim do combate."
L.QUEUE_HELD_CINEMATIC = "Aguardando o fim da cinemática."
L.QUEUE_HELD_OFF = "A narração está desligada."
L.NOT_DISCOVERED = "Você ainda não descobriu este lugar. Vá até lá para ler sua história."
L.MAP_LORE_FOR_FMT = "história de %1$s"
L.CMD_HEADING = "comandos (/spokenplaces, ou /spp):"
L.CMD_STATUS = "  /spp            -- estado da zona e da área atuais"
L.CMD_DIAGNOSTICS = "  /spp diagnostics -- Mostrar diagnóstico"
L.CMD_OPTIONS = "  /spp settings   -- a página Lugares das configurações"
L.CMD_WINDOW = "  /spp window     -- abre o Compêndio de Azeroth"
L.CMD_PANEL = "  /spp panel      -- História ao lado do mapa, liga ou desliga"
L.CMD_PLAY = "  /spp play       -- lê a história de onde você está"
L.CMD_STOP = "  /spp stop       -- para de ler"
L.CMD_VOICE = "  /spp voice      -- Ler histórias em voz alta, liga ou desliga"
L.CMD_AUTOPLAY = "  /spp autoplay   -- Ler automaticamente, liga ou desliga"
L.CMD_AUDIO = "  /spp audio      -- os pacotes de voz instalados"
L.CMD_LANG = "  /spp lang       -- Idioma do texto: lista, ou troca com /spp lang <code> ou auto"
L.CMD_FORGET = "  /spp forget     -- Esquecer lugares visitados"


-- Added in this release.
L.REASON_VOICE = "Marque Ler histórias em voz alta para usar isto."
L.OPT_FORGET_PLACES = "Esquecer lugares visitados"
L.OPT_FORGET_PLACES_DONE = "A lista de lugares ouvidos deste personagem foi limpa."
L.OPT_FORGET_PLACES_SHARED_DONE = "A lista de lugares ouvidos desta conta foi limpa."
L.OPT_FORGET_PLACES_CONFIRM = "Você vai esquecer %d lugares."
L.OPT_FORGET_PLACES_CONFIRM_ONE = "Você vai esquecer 1 lugar."
L.OPT_FORGET_ZONE = "Esquecer esta zona"
L.OPT_FORGET_ZONE_CONFIRM = "%s: você vai esquecer %d lugares."
L.OPT_FORGET_ZONE_CONFIRM_ONE = "%s: você vai esquecer 1 lugar."
L.OPT_FORGET_ZONE_DONE = "%s: os lugares ouvidos aqui foram esquecidos."
L.REASON_ZONE = "Vá a uma zona para usar isto."
L.OPT_FORGET = "Esquecer"
L.OPT_DOWNLOAD_ADDRESS = "Copie este endereço no seu navegador para baixar o pacote de voz."
L.OTHER_LANDS = "Outras terras"
L.BATTLEGROUNDS = "Campos de batalha"
L.DUNGEONS = "Masmorras e raides"
L.COMPENDIUM_PLACES = "Lugares"
L.LORE_PANEL_TITLE = "História do Lugar"
L.BOSS_LORE_TITLE = "História do chefe"
L.MAP_PANEL_EXPAND = "Mostrar História do Lugar"
L.PANEL_SHOWN = "História ao lado do mapa: ligado"
L.PANEL_HIDDEN = "História ao lado do mapa: desligado"
L.LORE_SEARCH = "Buscar lugares"
L.LORE_DISCOVERED_ONLY = "Só descobertas"
L.LORE_UNDISCOVERED_ONLY = "Só não descobertas"
L.LORE_VOICED_ONLY = "Só com voz"
L.LORE_SEARCH_NONE = "Nada encontrado."
L.REASON_DISCOVERY = "Marque Ler automaticamente para usar isto."
L.REASON_MAP_PANEL = "Marque História ao lado do mapa para usar isto."
L.OPT_RESET_PAGE_CONFIRM = "Voltar todas as configurações de Lugares ao padrão?"
L.OPT_PAGE_TITLE = "Lugares"
L.OPT_DEV_DEBUG = "Depuração de Lugares"
L.OPT_DEV_PREVIEW = "Oferecer traduções inacabadas"

L.OPEN_IN_COMPENDIUM = "Abrir no Compêndio de Azeroth"

SpokenPlaces:RegisterStrings("ptBR", L)
