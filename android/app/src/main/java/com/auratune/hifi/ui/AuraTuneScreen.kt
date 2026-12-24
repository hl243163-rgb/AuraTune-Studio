package com.auratune.hifi.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.auratune.hifi.dsp.*
import kotlin.math.log10
import kotlin.math.pow
import kotlin.math.round

enum class MobileTab(val title: String) {
    STYLES("调音风格"),
    PEQ("参量均衡"),
    SWEEP("试音扫频"),
    SETTINGS("设置")
}

@Composable
fun AuraTuneScreen(toneGen: ToneGenerator) {
    val context = LocalContext.current
    val snap by AuraAudioEngine.snapshot.collectAsState()
    var activeTab by remember { mutableStateOf(MobileTab.STYLES) }
    var presets by remember { mutableStateOf(PresetsRepository.loadAll(context)) }
    var selectedBandId by remember(snap.activeSlot) {
        mutableStateOf(snap.activeProfile.bands.firstOrNull()?.id)
    }

    // Tone generator UI state
    var tonePlaying by remember { mutableStateOf(toneGen.isPlaying) }
    var toneMode by remember { mutableStateOf(toneGen.mode) }
    var toneFreq by remember { mutableStateOf(toneGen.freqHz) }
    var toneLevel by remember { mutableStateOf(toneGen.levelDb) }

    val profile = snap.activeProfile
    val activeBand = profile.bands.find { it.id == selectedBandId } ?: profile.bands.firstOrNull()

    fun toast(msg: String) {
        Toast.makeText(context, msg, Toast.LENGTH_SHORT).show()
    }

    Scaffold(
        containerColor = AuraColors.Chassis,
        topBar = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(AuraColors.Panel)
                    .statusBarsPadding()
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Box(
                            modifier = Modifier
                                .size(30.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(AuraColors.GoldDim)
                                .border(1.dp, AuraColors.Gold, RoundedCornerShape(8.dp)),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(Icons.Default.Headphones, contentDescription = null, tint = AuraColors.Gold, modifier = Modifier.size(18.dp))
                        }
                        Column {
                            Text("AURATUNE HI-FI", fontWeight = FontWeight.Bold, fontSize = 14.sp, color = AuraColors.TextPrimary)
                            Text(
                                snap.statusText,
                                fontSize = 10.sp,
                                color = if (snap.globalAttached || snap.activeSessionIds.isNotEmpty()) AuraColors.Emerald else AuraColors.Gold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        // Slot A / B switch
                        Row(
                            modifier = Modifier
                                .clip(RoundedCornerShape(7.dp))
                                .background(AuraColors.Chassis)
                                .border(1.dp, AuraColors.Border, RoundedCornerShape(7.dp))
                                .padding(2.dp)
                        ) {
                            listOf("A", "B").forEach { slot ->
                                val sel = snap.activeSlot == slot
                                Box(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(5.dp))
                                        .background(if (sel) AuraColors.Elevated else Color.Transparent)
                                        .clickable { AuraAudioEngine.switchSlot(slot) }
                                        .padding(horizontal = 9.dp, vertical = 4.dp)
                                ) {
                                    Text(
                                        slot,
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = if (sel) AuraColors.Gold else AuraColors.TextSecondary
                                    )
                                }
                            }
                        }

                        // Master Bypass Toggle
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(7.dp))
                                .background(if (snap.bypass) Color(0x30FB4F66) else AuraColors.GoldDim)
                                .border(1.dp, if (snap.bypass) AuraColors.Crimson else AuraColors.Gold, RoundedCornerShape(7.dp))
                                .clickable { AuraAudioEngine.setBypass(!snap.bypass) }
                                .padding(horizontal = 10.dp, vertical = 5.dp)
                        ) {
                            Text(
                                if (snap.bypass) "已直通" else "生效中",
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.Bold,
                                color = if (snap.bypass) AuraColors.Crimson else AuraColors.Gold
                            )
                        }
                    }
                }
            }
        },
        bottomBar = {
            NavigationBar(
                containerColor = AuraColors.Panel,
                tonalElevation = 0.dp
            ) {
                val icons = mapOf(
                    MobileTab.STYLES to Icons.Default.Palette,
                    MobileTab.PEQ to Icons.Default.Tune,
                    MobileTab.SWEEP to Icons.Default.GraphicEq,
                    MobileTab.SETTINGS to Icons.Default.Settings,
                )
                MobileTab.entries.forEach { tab ->
                    NavigationBarItem(
                        selected = activeTab == tab,
                        onClick = { activeTab = tab },
                        icon = { Icon(icons[tab]!!, contentDescription = tab.title) },
                        label = { Text(tab.title, fontSize = 11.sp) },
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = AuraColors.Gold,
                            selectedTextColor = AuraColors.Gold,
                            indicatorColor = AuraColors.GoldDim,
                            unselectedIconColor = AuraColors.TextSecondary,
                            unselectedTextColor = AuraColors.TextSecondary,
                        )
                    )
                }
            }
        }
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            // Persistent Interactive Hero PEQ Curve on tuning tabs
            if (activeTab != MobileTab.SETTINGS) {
                PeqCurveCanvas(
                    bands = profile.bands,
                    selectedBandId = activeBand?.id,
                    effectivePreampDb = snap.effectivePreampDb,
                    bypass = snap.bypass,
                    sweepFreqHz = if (tonePlaying && toneMode == ToneMode.SINE) toneFreq else null,
                    onSelectBand = { selectedBandId = it },
                    onDragBand = { id, nf, ng ->
                        val updatedBands = profile.bands.map { b ->
                            if (b.id == id) b.copy(freq = nf, gainDb = ng) else b
                        }
                        AuraAudioEngine.updateActiveProfile(profile.copy(bands = updatedBands))
                    }
                )
            }

            // Active Tab Content
            when (activeTab) {
                MobileTab.STYLES -> StylesTabContent(
                    presets = presets,
                    activeSlot = snap.activeSlot,
                    activeProfile = profile,
                    onApply = { p, slot ->
                        AuraAudioEngine.loadProfileToSlot(p, slot)
                        if (slot == snap.activeSlot) {
                            selectedBandId = p.bands.firstOrNull()?.id
                            toast("已切换：${p.name}")
                        } else {
                            toast("已载入 Slot $slot，点顶部 A/B 对比")
                        }
                    },
                    onSaveCustom = { name ->
                        val custom = profile.copy(
                            id = "custom_${System.currentTimeMillis()}",
                            name = name,
                            category = "自定义",
                            description = "手机端自定义保存的 Hi-Fi 曲线"
                        )
                        PresetsRepository.saveCustom(context, custom)
                        presets = PresetsRepository.loadAll(context)
                        toast("已保存风格「$name」")
                    }
                )

                MobileTab.PEQ -> PeqEditorTabContent(
                    profile = profile,
                    activeBand = activeBand,
                    onSelectBand = { selectedBandId = it },
                    onUpdateBand = { updated ->
                        val newList = profile.bands.map { if (it.id == updated.id) updated else it }
                        AuraAudioEngine.updateActiveProfile(profile.copy(bands = newList))
                    },
                    onAddBand = {
                        if (profile.bands.size >= 15) {
                            toast("最多支持 15 段参量节点")
                        } else {
                            val nb = PeqBand("b_${System.currentTimeMillis()}", true, FilterType.PK, 1000.0, 0.0, 1.6)
                            val newList = (profile.bands + nb).sortedBy { it.freq }
                            AuraAudioEngine.updateActiveProfile(profile.copy(bands = newList))
                            selectedBandId = nb.id
                        }
                    },
                    onDeleteBand = { id ->
                        if (profile.bands.size > 1) {
                            val rem = profile.bands.filterNot { it.id == id }
                            AuraAudioEngine.updateActiveProfile(profile.copy(bands = rem))
                            selectedBandId = rem.firstOrNull()?.id
                        }
                    },
                    onResetFlat = {
                        val flat = profile.bands.map { it.copy(gainDb = 0.0, enabled = true) }
                        AuraAudioEngine.updateActiveProfile(profile.copy(bands = flat))
                        toast("全部频段已归零平直")
                    }
                )

                MobileTab.SWEEP -> SweepTabContent(
                    playing = tonePlaying,
                    mode = toneMode,
                    freqHz = toneFreq,
                    levelDb = toneLevel,
                    onTogglePlay = {
                        if (tonePlaying) {
                            toneGen.stop()
                            tonePlaying = false
                        } else {
                            toneGen.mode = toneMode
                            toneGen.freqHz = toneFreq
                            toneGen.levelDb = toneLevel
                            toneGen.start()
                            tonePlaying = true
                        }
                    },
                    onChangeMode = { m ->
                        toneMode = m
                        toneGen.mode = m
                    },
                    onChangeFreq = { f ->
                        toneFreq = f
                        toneGen.freqHz = f
                    },
                    onChangeLevel = { l ->
                        toneLevel = l
                        toneGen.levelDb = l
                    },
                    onAddNotchAtFreq = { f ->
                        val nb = PeqBand("n_${System.currentTimeMillis()}", true, FilterType.PK, round(f), -4.5, 4.8)
                        val newList = (profile.bands + nb).sortedBy { it.freq }
                        AuraAudioEngine.updateActiveProfile(profile.copy(bands = newList))
                        selectedBandId = nb.id
                        toast("已在 ${f.toInt()} Hz 添加 -4.5 dB 削峰点")
                    }
                )

                MobileTab.SETTINGS -> SettingsTabContent(
                    snap = snap,
                    profile = profile,
                    onRestartGlobal = {
                        AuraTuneService.start(context)
                        AuraAudioEngine.startGlobal()
                        toast("已重新挂载系统 31 段音频引擎")
                    },
                    onUpdateProfile = { AuraAudioEngine.updateActiveProfile(it) },
                    onImportApo = { raw ->
                        val (pre, bands) = BiquadMath.parseEqualizerApo(raw)
                        if (bands.isEmpty()) {
                            toast("未识别到有效 APO Filter 行")
                        } else {
                            val imported = profile.copy(
                                name = "导入的 APO 配置",
                                bands = bands,
                                autoPreamp = (pre == null),
                                manualPreampDb = pre ?: 0.0
                            )
                            AuraAudioEngine.updateActiveProfile(imported)
                            selectedBandId = bands.firstOrNull()?.id
                            toast("成功导入 ${bands.size} 段参量 EQ！")
                        }
                    },
                    onCopyApo = {
                        val txt = BiquadMath.exportEqualizerApo(profile)
                        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                        cm.setPrimaryClip(ClipData.newPlainText("AuraTune APO EQ", txt))
                        toast("已复制 Equalizer APO 配置到剪贴板")
                    }
                )
            }
        }
    }
}

@Composable
private fun StylesTabContent(
    presets: List<TuningProfile>,
    activeSlot: String,
    activeProfile: TuningProfile,
    onApply: (TuningProfile, String) -> Unit,
    onSaveCustom: (String) -> Unit,
) {
    var filterMode by remember { mutableStateOf("all") }
    var showSaveDialog by remember { mutableStateOf(false) }
    var saveName by remember { mutableStateOf("") }
    val otherSlot = if (activeSlot == "A") "B" else "A"

    val filtered = remember(presets, filterMode) {
        when (filterMode) {
            "pure" -> presets.filter { it.isPure }
            "warm" -> presets.filter { !it.isPure }
            else -> presets
        }
    }

    Column(modifier = Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf("all" to "全部 (${presets.size})", "pure" to "纯净无染", "warm" to "氛围润色").forEach { (id, label) ->
                    FilterChip(
                        selected = filterMode == id,
                        onClick = { filterMode = id },
                        label = { Text(label, fontSize = 11.5.sp) }
                    )
                }
            }
            TextButton(onClick = {
                saveName = activeProfile.name
                showSaveDialog = true
            }) {
                Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(2.dp))
                Text("存为风格", fontSize = 12.sp)
            }
        }

        LazyColumn(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            items(filtered, key = { it.id }) { p ->
                val isCur = activeProfile.name == p.name
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (isCur) AuraColors.GoldDim else AuraColors.Card)
                        .border(1.dp, if (isCur) AuraColors.Gold else AuraColors.Border, RoundedCornerShape(10.dp))
                        .clickable { onApply(p, activeSlot) }
                        .padding(11.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            p.name,
                            fontWeight = FontWeight.Bold,
                            fontSize = 13.5.sp,
                            color = if (isCur) AuraColors.Gold else AuraColors.TextPrimary,
                            modifier = Modifier.weight(1f)
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                p.category,
                                fontSize = 10.sp,
                                color = if (p.isPure) AuraColors.Cyan else AuraColors.Gold,
                                modifier = Modifier
                                    .clip(RoundedCornerShape(4.dp))
                                    .background(if (p.isPure) AuraColors.CyanDim else AuraColors.GoldDim)
                                    .padding(horizontal = 6.dp, vertical = 2.dp)
                            )
                            Text(
                                "载入 $otherSlot",
                                fontSize = 10.5.sp,
                                color = AuraColors.TextPrimary,
                                modifier = Modifier
                                    .clip(RoundedCornerShape(5.dp))
                                    .background(AuraColors.Elevated)
                                    .clickable { onApply(p, otherSlot) }
                                    .padding(horizontal = 7.dp, vertical = 3.dp)
                            )
                        }
                    }
                    Text(p.description, fontSize = 11.5.sp, color = AuraColors.TextSecondary, lineHeight = 16.sp)
                }
            }
        }
    }

    if (showSaveDialog) {
        AlertDialog(
            onDismissRequest = { showSaveDialog = false },
            containerColor = AuraColors.Panel,
            title = { Text("保存当前调音为新风格", fontSize = 16.sp) },
            text = {
                OutlinedTextField(
                    value = saveName,
                    onValueChange = { saveName = it },
                    label = { Text("风格名称") },
                    singleLine = true
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    if (saveName.isNotBlank()) {
                        onSaveCustom(saveName.trim())
                        showSaveDialog = false
                    }
                }) { Text("保存") }
            },
            dismissButton = {
                TextButton(onClick = { showSaveDialog = false }) { Text("取消") }
            }
        )
    }
}

@Composable
private fun PeqEditorTabContent(
    profile: TuningProfile,
    activeBand: PeqBand?,
    onSelectBand: (String) -> Unit,
    onUpdateBand: (PeqBand) -> Unit,
    onAddBand: () -> Unit,
    onDeleteBand: (String) -> Unit,
    onResetFlat: () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        // Horizontal band pills
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            profile.bands.forEachIndexed { idx, b ->
                val sel = b.id == activeBand?.id
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .background(if (sel) AuraColors.GoldDim else AuraColors.Card)
                        .border(1.dp, if (sel) AuraColors.Gold else AuraColors.Border, RoundedCornerShape(8.dp))
                        .clickable { onSelectBand(b.id) }
                        .padding(horizontal = 10.dp, vertical = 6.dp)
                ) {
                    Text(
                        "#${idx + 1} ${if (b.freq >= 1000) "${"%.1f".format(b.freq / 1000)}k" else "${b.freq.toInt()}"} (${"%+.1f".format(b.gainDb)})",
                        fontSize = 11.sp,
                        fontFamily = FontFamily.Monospace,
                        color = if (!b.enabled) AuraColors.TextMuted else if (sel) AuraColors.Gold else AuraColors.TextPrimary
                    )
                }
            }
            FilledTonalButton(onClick = onAddBand, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                Text("+ 频段", fontSize = 11.sp)
            }
            OutlinedButton(onClick = onResetFlat, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                Text("归零", fontSize = 11.sp)
            }
        }

        if (activeBand != null) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(AuraColors.Card)
                    .border(1.dp, AuraColors.Border, RoundedCornerShape(10.dp))
                    .padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("选中频段精调", fontWeight = FontWeight.Bold, color = AuraColors.Gold, fontSize = 13.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Switch(
                            checked = activeBand.enabled,
                            onCheckedChange = { onUpdateBand(activeBand.copy(enabled = it)) }
                        )
                        IconButton(onClick = { onDeleteBand(activeBand.id) }, enabled = profile.bands.size > 1) {
                            Icon(Icons.Default.Delete, contentDescription = "删除频段", tint = AuraColors.Crimson)
                        }
                    }
                }

                // Filter type chips
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    FilterType.entries.forEach { ft ->
                        FilterChip(
                            selected = activeBand.type == ft,
                            onClick = { onUpdateBand(activeBand.copy(type = ft)) },
                            label = { Text("${ft.code} ${ft.label}", fontSize = 11.sp) }
                        )
                    }
                }

                // Frequency log slider
                val logF = log10(activeBand.freq.coerceIn(20.0, 20000.0)).toFloat()
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("中心频率", fontSize = 12.sp, color = AuraColors.TextSecondary)
                    Text("${activeBand.freq.toInt()} Hz", fontSize = 12.sp, fontFamily = FontFamily.Monospace, color = AuraColors.Gold)
                }
                Slider(
                    value = logF,
                    onValueChange = { v -> onUpdateBand(activeBand.copy(freq = round(10.0.pow(v.toDouble())))) },
                    valueRange = log10(20.0).toFloat()..log10(20000.0).toFloat()
                )

                // Gain slider
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("增益 Gain", fontSize = 12.sp, color = AuraColors.TextSecondary)
                    Text("${"%+.1f".format(activeBand.gainDb)} dB", fontSize = 12.sp, fontFamily = FontFamily.Monospace, color = AuraColors.Gold)
                }
                Slider(
                    value = activeBand.gainDb.toFloat(),
                    onValueChange = { v -> onUpdateBand(activeBand.copy(gainDb = round(v * 10.0) / 10.0)) },
                    valueRange = -15f..15f
                )

                // Q slider
                val logQ = log10(activeBand.q.coerceIn(0.25, 12.0)).toFloat()
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("品质因数 Q（越大越窄）", fontSize = 12.sp, color = AuraColors.TextSecondary)
                    Text("Q = ${"%.2f".format(activeBand.q)}", fontSize = 12.sp, fontFamily = FontFamily.Monospace, color = AuraColors.Cyan)
                }
                Slider(
                    value = logQ,
                    onValueChange = { v -> onUpdateBand(activeBand.copy(q = round(10.0.pow(v.toDouble()) * 100.0) / 100.0)) },
                    valueRange = log10(0.25).toFloat()..log10(12.0).toFloat()
                )
            }
        }
    }
}

@Composable
private fun SweepTabContent(
    playing: Boolean,
    mode: ToneMode,
    freqHz: Double,
    levelDb: Double,
    onTogglePlay: () -> Unit,
    onChangeMode: (ToneMode) -> Unit,
    onChangeFreq: (Double) -> Unit,
    onChangeLevel: (Double) -> Unit,
    onAddNotchAtFreq: (Double) -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .background(AuraColors.Card)
                .border(1.dp, AuraColors.Border, RoundedCornerShape(10.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text("内置试音曲 & 找齿音扫频器", fontWeight = FontWeight.Bold, color = AuraColors.Cyan, fontSize = 14.sp)
            Text(
                "手机内置 48kHz 立体声发生器，直接走本软件 31 段引擎，随时测试 EQ 效果或缓慢扫频定位 5k~9kHz 刺耳齿音点。",
                fontSize = 11.5.sp,
                color = AuraColors.TextSecondary
            )

            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                ToneMode.entries.forEach { m ->
                    FilterChip(
                        selected = mode == m,
                        onClick = { onChangeMode(m) },
                        label = { Text(m.label, fontSize = 11.5.sp) }
                    )
                }
            }

            if (mode == ToneMode.SINE) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("当前扫频位置", fontSize = 12.sp, color = AuraColors.TextSecondary)
                    Text("${freqHz.toInt()} Hz", fontSize = 13.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, color = AuraColors.Cyan)
                }
                Slider(
                    value = log10(freqHz.coerceIn(20.0, 20000.0)).toFloat(),
                    onValueChange = { v -> onChangeFreq(round(10.0.pow(v.toDouble()))) },
                    valueRange = log10(20.0).toFloat()..log10(20000.0).toFloat()
                )
            }

            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("安全输出电平（最高 -3 dBFS 护耳）", fontSize = 12.sp, color = AuraColors.TextSecondary)
                Text("${levelDb.toInt()} dBFS", fontSize = 12.sp, fontFamily = FontFamily.Monospace, color = AuraColors.Gold)
            }
            Slider(
                value = levelDb.toFloat(),
                onValueChange = { onChangeLevel(round(it.toDouble())) },
                valueRange = -45f..-3f
            )

            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = onTogglePlay,
                    modifier = Modifier.weight(1f),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (playing) AuraColors.Crimson else AuraColors.Gold,
                        contentColor = if (playing) Color.White else Color.Black
                    )
                ) {
                    Icon(if (playing) Icons.Default.Stop else Icons.Default.PlayArrow, contentDescription = null)
                    Spacer(Modifier.width(4.dp))
                    Text(if (playing) "停止播放" else "开始试听", fontWeight = FontWeight.Bold)
                }

                if (mode == ToneMode.SINE) {
                    FilledTonalButton(onClick = { onAddNotchAtFreq(freqHz) }) {
                        Text("+ 削峰 ${freqHz.toInt()}Hz", fontSize = 11.5.sp)
                    }
                }
            }
        }
    }
}

@Composable
private fun SettingsTabContent(
    snap: EngineSnapshot,
    profile: TuningProfile,
    onRestartGlobal: () -> Unit,
    onUpdateProfile: (TuningProfile) -> Unit,
    onImportApo: (String) -> Unit,
    onCopyApo: () -> Unit,
) {
    var apoInput by remember { mutableStateOf("") }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        // Android Audio Engine Card
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .background(AuraColors.Card)
                .border(1.dp, AuraColors.Border, RoundedCornerShape(10.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text("安卓全局调音引擎 (免 Root)", fontWeight = FontWeight.Bold, color = AuraColors.Gold, fontSize = 14.sp)
            Text(
                "基于安卓官方 31 段 DynamicsProcessing 底层接口，插上原道 NK1 等 USB-C 小尾巴后，打开网易云音乐 / QQ音乐 / B站即可直接生效，无需切换设备。",
                fontSize = 11.5.sp,
                color = AuraColors.TextSecondary
            )
            Text(
                "当前状态：${snap.statusText}",
                fontSize = 12.sp,
                color = AuraColors.Emerald,
                fontFamily = FontFamily.Monospace
            )
            if (snap.lastError != null) {
                Text(snap.lastError, fontSize = 11.sp, color = AuraColors.Gold)
            }
            Button(onClick = onRestartGlobal, modifier = Modifier.fillMaxWidth()) {
                Icon(Icons.Default.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(6.dp))
                Text("重新挂载全局 31 段引擎 / 启动后台保活")
            }
        }

        // Safety Protection Card
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .background(AuraColors.Card)
                .border(1.dp, AuraColors.Border, RoundedCornerShape(10.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text("护耳防破音保护", fontWeight = FontWeight.Bold, color = AuraColors.Cyan, fontSize = 14.sp)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("自动防削波 Preamp", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    Text("拉高 EQ 时自动整体降电平，防止音乐破音", fontSize = 11.sp, color = AuraColors.TextMuted)
                }
                Switch(
                    checked = profile.autoPreamp,
                    onCheckedChange = { onUpdateProfile(profile.copy(autoPreamp = it)) }
                )
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("砖墙防爆音限制器 (Clip Guard)", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    Text("给水月雨准星等高敏耳塞兜底防炸耳 (-0.3 dB)", fontSize = 11.sp, color = AuraColors.TextMuted)
                }
                Switch(
                    checked = profile.limiterEnabled,
                    onCheckedChange = { onUpdateProfile(profile.copy(limiterEnabled = it)) }
                )
            }
        }

        // Import / Export APO Card
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .background(AuraColors.Card)
                .border(1.dp, AuraColors.Border, RoundedCornerShape(10.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text("与电脑端 AuraTune / Equalizer APO 互通", fontWeight = FontWeight.Bold, color = AuraColors.TextPrimary, fontSize = 14.sp)
            OutlinedButton(onClick = onCopyApo, modifier = Modifier.fillMaxWidth()) {
                Icon(Icons.Default.ContentCopy, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(6.dp))
                Text("复制当前 EQ (Equalizer APO 格式)")
            }
            OutlinedTextField(
                value = apoInput,
                onValueChange = { apoInput = it },
                label = { Text("粘贴电脑端导出的 Equalizer APO 文本") },
                minLines = 3,
                maxLines = 5,
                modifier = Modifier.fillMaxWidth()
            )
            Button(
                onClick = {
                    onImportApo(apoInput)
                    apoInput = ""
                },
                enabled = apoInput.isNotBlank(),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("解析并应用到当前槽位")
            }
        }
    }
}
