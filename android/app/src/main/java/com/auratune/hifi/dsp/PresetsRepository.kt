package com.auratune.hifi.dsp

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

object PresetsRepository {

    val builtinPresets: List<TuningProfile> = listOf(
        TuningProfile(
            id = "pure_harman",
            name = "纯净哈曼解析 (无胆味)",
            category = "纯净 / 杂食标杆",
            description = "0 音染 64-bit 哈曼入耳标杆：极低频干净深潜、中频直白通透、瞬态利落，配水月雨准星+原道NK1最耐听。",
            isPure = true,
            bands = listOf(
                PeqBand("b1", true, FilterType.LSQ, 78.0, 3.0, 0.71),
                PeqBand("b2", true, FilterType.PK, 210.0, -0.8, 1.2),
                PeqBand("b3", true, FilterType.PK, 3000.0, -0.8, 2.0),
                PeqBand("b4", true, FilterType.PK, 6300.0, -1.2, 3.5),
                PeqBand("b5", true, FilterType.PK, 8100.0, -2.0, 4.2),
                PeqBand("b6", true, FilterType.HSQ, 12500.0, 0.8, 0.71),
            ),
        ),
        TuningProfile(
            id = "pure_crystal_vocal",
            name = "冰透高解析纯人声 (无胆味)",
            category = "纯净 / 清透人声",
            description = "削净 210Hz 肥厚感，人声线条清晰如水晶、背景漆黑、口型结像非常精准。",
            isPure = true,
            bands = listOf(
                PeqBand("b1", true, FilterType.LSQ, 60.0, 1.2, 0.75),
                PeqBand("b2", true, FilterType.PK, 210.0, -2.0, 1.3),
                PeqBand("b3", true, FilterType.PK, 1750.0, 1.8, 1.6),
                PeqBand("b4", true, FilterType.PK, 3600.0, 1.0, 2.4),
                PeqBand("b5", true, FilterType.PK, 7200.0, -2.4, 4.5),
                PeqBand("b6", true, FilterType.HSQ, 12000.0, 2.0, 0.71),
            ),
        ),
        TuningProfile(
            id = "pure_acg_female",
            name = "极净空灵女声 (无胆味 · ACG)",
            category = "纯净 / ACG 女声",
            description = "保留水月雨清丽通透女声，零暖糊染色，6.6kHz 精准抑齿音，听日系与二次元绝配。",
            isPure = true,
            bands = listOf(
                PeqBand("b1", true, FilterType.LSQ, 65.0, 0.8, 0.71),
                PeqBand("b2", true, FilterType.PK, 250.0, -1.6, 1.4),
                PeqBand("b3", true, FilterType.PK, 2000.0, 2.0, 1.7),
                PeqBand("b4", true, FilterType.PK, 3500.0, 1.4, 2.2),
                PeqBand("b5", true, FilterType.PK, 6600.0, -2.8, 4.6),
                PeqBand("b6", true, FilterType.HSQ, 11500.0, 2.2, 0.71),
            ),
        ),
        TuningProfile(
            id = "pure_tight_edm",
            name = "极速瞬态紧实电音 (无胆味)",
            category = "纯净 / 电音低音",
            description = "释放 10mm 铝镁动圈极速瞬态：40~80Hz 紧实高弹深潜，收放干脆不拖尾。",
            isPure = true,
            bands = listOf(
                PeqBand("b1", true, FilterType.LSQ, 75.0, 4.5, 0.8),
                PeqBand("b2", true, FilterType.PK, 200.0, -2.2, 1.5),
                PeqBand("b3", true, FilterType.PK, 1100.0, 0.5, 1.4),
                PeqBand("b4", true, FilterType.PK, 3000.0, -0.8, 2.2),
                PeqBand("b5", true, FilterType.PK, 8000.0, -1.6, 4.0),
                PeqBand("b6", true, FilterType.HSQ, 11500.0, 2.4, 0.71),
            ),
        ),
        TuningProfile(
            id = "pure_acoustic",
            name = "纯净原声器乐 & 室内乐 (无胆味)",
            category = "纯净 / 器乐古典",
            description = "真实还原钢琴、吉他、小提琴的木质与琴弦泛音，微压 3.1kHz 久听清雅立体。",
            isPure = true,
            bands = listOf(
                PeqBand("b1", true, FilterType.LSQ, 70.0, 1.6, 0.71),
                PeqBand("b2", true, FilterType.PK, 320.0, -0.6, 1.2),
                PeqBand("b3", true, FilterType.PK, 1400.0, 0.8, 1.4),
                PeqBand("b4", true, FilterType.PK, 3100.0, -1.5, 2.0),
                PeqBand("b5", true, FilterType.PK, 8000.0, -1.8, 3.8),
                PeqBand("b6", true, FilterType.HSQ, 13000.0, 2.2, 0.71),
            ),
        ),
        TuningProfile(
            id = "studio_flat",
            name = "录音棚白开水监听 (Studio Flat)",
            category = "纯净 / 原味监听",
            description = "严丝合缝贴合 IEF Neutral 中性参考曲线，去除中高频峰谷，还原母带原貌。",
            isPure = true,
            bands = listOf(
                PeqBand("b1", true, FilterType.LSQ, 80.0, -2.2, 0.71),
                PeqBand("b2", true, FilterType.PK, 2800.0, -1.8, 2.0),
                PeqBand("b3", true, FilterType.PK, 5000.0, -1.4, 2.4),
                PeqBand("b4", true, FilterType.PK, 8000.0, -3.2, 3.5),
                PeqBand("b5", true, FilterType.HSQ, 13000.0, -1.2, 0.71),
            ),
        ),
        TuningProfile(
            id = "fps_footsteps",
            name = "FPS 精准脚步声辨位 (瓦/三角洲)",
            category = "纯净 / 竞技 FPS",
            description = "收紧爆炸低频遮蔽，精准突出 240Hz 脚步基频与 2.6k~4.5kHz 换弹拉栓细节，压制枪声刺耳。",
            isPure = true,
            bands = listOf(
                PeqBand("b1", true, FilterType.LSQ, 85.0, -2.5, 0.75),
                PeqBand("b2", true, FilterType.PK, 240.0, 1.8, 1.6),
                PeqBand("b3", true, FilterType.PK, 1000.0, -0.8, 1.2),
                PeqBand("b4", true, FilterType.PK, 2600.0, 2.2, 2.0),
                PeqBand("b5", true, FilterType.PK, 4500.0, 1.8, 2.5),
                PeqBand("b6", true, FilterType.PK, 8200.0, -2.5, 4.5),
            ),
        ),
        TuningProfile(
            id = "warm_pop",
            name = "Hi-Fi 流行人声温润",
            category = "氛围 / 流行人声",
            description = "补足 75Hz 极低频氛围与 180Hz 人声厚度，微收 3k/8kHz 亮刺，温暖顺滑百听不厌。",
            isPure = false,
            bands = listOf(
                PeqBand("b1", true, FilterType.LSQ, 75.0, 3.2, 0.71),
                PeqBand("b2", true, FilterType.PK, 180.0, 1.2, 1.1),
                PeqBand("b3", true, FilterType.PK, 550.0, 0.5, 1.2),
                PeqBand("b4", true, FilterType.PK, 2950.0, -1.5, 2.2),
                PeqBand("b5", true, FilterType.PK, 6200.0, -1.6, 3.2),
                PeqBand("b6", true, FilterType.PK, 8100.0, -2.2, 4.2),
                PeqBand("b7", true, FilterType.HSQ, 12500.0, 1.0, 0.71),
            ),
        ),
        TuningProfile(
            id = "basshead_hiphop",
            name = "动感说唱 / 炸裂低音炮",
            category = "氛围 / Hip-Hop",
            description = "52Hz~85Hz 强劲超重低音下潜 + 挖净 220Hz 杜绝闷糊，鼓点拳拳到肉。",
            isPure = false,
            bands = listOf(
                PeqBand("b1", true, FilterType.LSQ, 85.0, 5.5, 0.75),
                PeqBand("b2", true, FilterType.PK, 52.0, 1.8, 1.4),
                PeqBand("b3", true, FilterType.PK, 220.0, -2.4, 1.4),
                PeqBand("b4", true, FilterType.PK, 3100.0, -1.2, 2.0),
                PeqBand("b5", true, FilterType.PK, 7800.0, -1.5, 3.5),
                PeqBand("b6", true, FilterType.HSQ, 11000.0, 2.2, 0.71),
            ),
        ),
        TuningProfile(
            id = "rock_live",
            name = "摇滚 / 金属 Live 现场",
            category = "氛围 / 摇滚现场",
            description = "强化 75Hz 底鼓冲击与 2.1k~4.2kHz 电吉他张力，削平 7.6kHz 镲片尖刺。",
            isPure = false,
            bands = listOf(
                PeqBand("b1", true, FilterType.LSQ, 75.0, 3.2, 0.85),
                PeqBand("b2", true, FilterType.PK, 110.0, 1.6, 1.8),
                PeqBand("b3", true, FilterType.PK, 400.0, -2.0, 1.4),
                PeqBand("b4", true, FilterType.PK, 2100.0, 2.0, 1.6),
                PeqBand("b5", true, FilterType.PK, 4200.0, 1.4, 2.0),
                PeqBand("b6", true, FilterType.PK, 7600.0, -2.8, 4.0),
                PeqBand("b7", true, FilterType.HSQ, 12000.0, 1.8, 0.71),
            ),
        ),
        TuningProfile(
            id = "late_night",
            name = "深夜护耳耐听 (等响度舒缓)",
            category = "护耳 / 深夜久听",
            description = "小音量等响度补偿，温和压低 2.9k~8kHz 易疲劳区，连听数小时耳朵轻松不累。",
            isPure = false,
            bands = listOf(
                PeqBand("b1", true, FilterType.LSQ, 95.0, 3.4, 0.71),
                PeqBand("b2", true, FilterType.PK, 280.0, 0.8, 1.1),
                PeqBand("b3", true, FilterType.PK, 2900.0, -2.8, 1.6),
                PeqBand("b4", true, FilterType.PK, 5200.0, -2.2, 2.2),
                PeqBand("b5", true, FilterType.PK, 8000.0, -3.0, 3.0),
                PeqBand("b6", true, FilterType.HSQ, 13000.0, 1.0, 0.71),
            ),
        ),
        TuningProfile(
            id = "cinema_imax",
            name = "影院全景沉浸 (电影 / 3A)",
            category = "影音 / 电影沉浸",
            description = "68Hz 影院级极低频震撼冲击 + 1.7kHz 对白人声穿透清晰，手机看大片沉浸感拉满。",
            isPure = true,
            bands = listOf(
                PeqBand("b1", true, FilterType.LSQ, 68.0, 4.6, 0.71),
                PeqBand("b2", true, FilterType.PK, 230.0, -1.4, 1.3),
                PeqBand("b3", true, FilterType.PK, 1700.0, 1.8, 1.5),
                PeqBand("b4", true, FilterType.PK, 3200.0, -1.2, 2.0),
                PeqBand("b5", true, FilterType.PK, 8000.0, -1.8, 3.5),
                PeqBand("b6", true, FilterType.HSQ, 13000.0, 1.6, 0.71),
            ),
        ),
    )

    private const val PREFS_NAME = "auratune_custom_presets"
    private const val KEY_LIST = "presets_json"

    fun loadAll(context: Context): List<TuningProfile> {
        val custom = loadCustom(context)
        return builtinPresets + custom
    }

    fun saveCustom(context: Context, profile: TuningProfile) {
        val list = loadCustom(context).filterNot { it.id == profile.id } + profile
        val arr = JSONArray()
        for (p in list) {
            val obj = JSONObject()
            obj.put("id", p.id)
            obj.put("name", p.name)
            obj.put("category", p.category)
            obj.put("description", p.description)
            obj.put("isPure", p.isPure)
            val bArr = JSONArray()
            for (b in p.bands) {
                val bo = JSONObject()
                bo.put("id", b.id)
                bo.put("enabled", b.enabled)
                bo.put("type", b.type.code)
                bo.put("freq", b.freq)
                bo.put("gainDb", b.gainDb)
                bo.put("q", b.q)
                bArr.put(bo)
            }
            obj.put("bands", bArr)
            arr.put(obj)
        }
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_LIST, arr.toString())
            .apply()
    }

    private fun loadCustom(context: Context): List<TuningProfile> {
        val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_LIST, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).map { i ->
                val obj = arr.getJSONObject(i)
                val bArr = obj.getJSONArray("bands")
                val bands = (0 until bArr.length()).map { j ->
                    val bo = bArr.getJSONObject(j)
                    PeqBand(
                        id = bo.optString("id", "b${j + 1}"),
                        enabled = bo.optBoolean("enabled", true),
                        type = FilterType.fromApoCode(bo.optString("type", "PK")),
                        freq = bo.optDouble("freq", 1000.0),
                        gainDb = bo.optDouble("gainDb", 0.0),
                        q = bo.optDouble("q", 1.41),
                    )
                }
                TuningProfile(
                    id = obj.getString("id"),
                    name = obj.getString("name"),
                    category = obj.optString("category", "自定义"),
                    description = obj.optString("description", "用户自定义调音预设"),
                    isPure = obj.optBoolean("isPure", true),
                    bands = bands,
                )
            }
        } catch (_: Exception) {
            emptyList()
        }
    }
}
