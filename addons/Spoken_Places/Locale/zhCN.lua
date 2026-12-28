-- zhCN. Simplified Chinese interface strings for Spoken Places.
--
-- Every key in Locale/enUS.lua belongs here, with the same positional format
-- arguments (%1$s) in whatever order this language needs them. Anything missing
-- falls back to English at runtime, and the shortfall is what keeps this language
-- out of the switcher -- see tools/locale/build-languages.mjs.

local _, SpokenPlaces = ...

if not Spoken:InterfaceIn("zhCN") then
	return
end

local L = {}

L.OPT_SECTION_MAP = "剧情"
L.OPT_MAP_PANEL = "在地图旁显示剧情"
L.OPT_PICTURES = "显示图片"
L.OPT_MAP_HIGHLIGHT = "次级地区高亮"
L.OPT_PANEL_WIDTH = "剧情面板宽度"
L.OPT_PLAY_BUTTON = "朗读剧情"
L.OPT_AUTOPLAY = "自动朗读"
L.OPT_AUTOPLAY_SUB = "包括次级地区"
L.OPT_AUTOPLAY_OFTEN = "每个地方的朗读频率"
L.OPT_OFTEN_DISCOVERED = "仅在发现时"
L.OPT_OFTEN_ONCE = "一次"
L.OPT_OFTEN_1D = "每天一次"
L.OPT_OFTEN_1W = "每周一次"
L.OPT_OFTEN_1MO = "每月一次"
L.OPT_AUTOPLAY_COMBAT = "进入战斗时停止"
L.OPT_SHARE_HISTORY = "角色间共享地点记录"
L.OPT_LANG_PROFILE_FMT = "此配置文件将以%1$s朗读剧情。输入 /reload 即可切换。"
L.OPT_REPORT_PROBLEM = "报告问题"
L.MENU_LORE_WINDOW = "打开艾泽拉斯百科"
L.MENU_ZONE_SETTINGS = "地点设置"

L.OPT_REPORT_LINE_ADDRESS = "复制此地址并在浏览器中打开，以报告该条目的问题。"

L.REPORT_BUTTON = "报告"
L.IN_ZONE_FMT = "位于%1$s"
L.DISCOVERED_FMT = "已发现 %1$d / %2$d"
L.ZONE_COUNT_FMT = "%1$d 个地区"
L.ZONE_COUNT_ONE = "1 个地区"
L.CONTINENT_COUNT_FMT = "%1$d 块大陆"
L.CONTINENT_COUNT_ONE = "1 块大陆"

L.QUEUE_HELD_COMBAT = "等待战斗结束。"
L.QUEUE_HELD_CINEMATIC = "等待过场动画结束。"
L.QUEUE_HELD_OFF = "旁白已关闭。"
L.NOT_DISCOVERED = "你还没有发现这个地点。前往那里即可阅读它的剧情。"
L.MAP_LORE_FOR_FMT = "%1$s的剧情"
L.CMD_HEADING = "命令（/spokenplaces 或 /spp）："
L.CMD_STATUS = "  /spp            -- 当前地区和次级地区状态"
L.CMD_DIAGNOSTICS = "  /spp diagnostics -- 显示诊断"
L.CMD_OPTIONS = "  /spp settings   -- 设置中的“地点”页面"
L.CMD_WINDOW = "  /spp window     -- 打开艾泽拉斯百科"
L.CMD_PANEL = "  /spp panel      -- “在地图旁显示剧情”开/关"
L.CMD_PLAY = "  /spp play       -- 朗读你所在地方的剧情"
L.CMD_STOP = "  /spp stop       -- 停止朗读"
L.CMD_VOICE = "  /spp voice      -- “朗读剧情”开/关"
L.CMD_AUTOPLAY = "  /spp autoplay   -- “自动朗读”开/关"
L.CMD_AUDIO = "  /spp audio      -- 已安装的语音包"
L.CMD_LANG = "  /spp lang       -- 文本语言：列出，或用 /spp lang <代码> 或 auto 切换"
L.CMD_FORGET = "  /spp forget     -- 忘记去过的地方"


-- Added in this release: new settings, profiles, module pages and windows.
L.REASON_VOICE = "开启“朗读剧情”后才能使用。"
L.OPT_FORGET_PLACES = "忘记去过的地方"
L.OPT_FORGET_PLACES_DONE = "已清除此角色已听过的地方列表。"
L.OPT_FORGET_PLACES_SHARED_DONE = "已清除此账号听过的地点记录。"
L.OPT_FORGET_PLACES_CONFIRM = "你将忘记 %d 个地方。"
L.OPT_FORGET_PLACES_CONFIRM_ONE = "你将忘记 1 个地方。"
L.OPT_FORGET_ZONE = "忘记此区域"
L.OPT_FORGET_ZONE_CONFIRM = "%s：你将忘记 %d 个地方。"
L.OPT_FORGET_ZONE_CONFIRM_ONE = "%s：你将忘记 1 个地方。"
L.OPT_FORGET_ZONE_DONE = "%s：已忘记在此听过的地方。"
L.REASON_ZONE = "进入一个区域后才能使用。"
L.OPT_FORGET = "忘记"
L.OPT_DOWNLOAD_ADDRESS = "将此地址复制到浏览器中以下载语音包。"
L.OTHER_LANDS = "其他地区"
L.BATTLEGROUNDS = "战场"
L.DUNGEONS = "地下城与团队副本"
L.COMPENDIUM_PLACES = "地点"
L.LORE_PANEL_TITLE = "地点剧情"
L.BOSS_LORE_TITLE = "首领剧情"
L.MAP_PANEL_EXPAND = "显示地点剧情"
L.PANEL_SHOWN = "在地图旁显示剧情：开启"
L.PANEL_HIDDEN = "在地图旁显示剧情：关闭"
L.LORE_SEARCH = "搜索地点"
L.LORE_DISCOVERED_ONLY = "仅显示已发现的"
L.LORE_UNDISCOVERED_ONLY = "仅显示未发现的"
L.LORE_VOICED_ONLY = "仅显示有语音的"
L.LORE_SEARCH_NONE = "没有匹配的结果。"
L.REASON_DISCOVERY = "开启“自动朗读”后才能使用。"
L.REASON_MAP_PANEL = "开启“在地图旁显示剧情”后才能使用。"
L.OPT_RESET_PAGE_CONFIRM = "将所有地点设置恢复为默认值？"
L.OPT_PAGE_TITLE = "地点"
L.OPT_DEV_DEBUG = "地点调试信息"
L.OPT_DEV_PREVIEW = "提供未完成的翻译"

L.OPEN_IN_COMPENDIUM = "在艾泽拉斯百科中打开"

SpokenPlaces:RegisterStrings("zhCN", L)
