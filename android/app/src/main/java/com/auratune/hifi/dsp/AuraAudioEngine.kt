package com.auratune.hifi.dsp

import android.media.audiofx.DynamicsProcessing
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.concurrent.ConcurrentHashMap

data class EngineSnapshot(
    val globalAttached: Boolean = false,
    val activeSessionIds: Set<Int> = emptySet(),
    val bypass: Boolean = false,
    val activeSlot: String = "A",
    val slotA: TuningProfile = PresetsRepository.builtinPresets.first(),
    val slotB: TuningProfile = PresetsRepository.builtinPresets.getOrElse(1) { PresetsRepository.builtinPresets.first() },
    val effectivePreampDb: Double = -3.5,
    val statusText: String = "正在初始化 AudioFlinger 引擎...",
    val lastError: String? = null,
) {
    val activeProfile: TuningProfile get() = if (activeSlot == "A") slotA else slotB
}

/**
 * Native Android zero-root system-wide Hi-Fi audio engine powered by DynamicsProcessing (API 28+).
 * Supports BOTH Global Output Mix (Session 0) AND per-app audio session auto-attachment (Wavelet-style).
 */
object AuraAudioEngine {

    private val lock = Any()
    private val sessions = ConcurrentHashMap<Int, DynamicsProcessing>()
    private var globalEffect: DynamicsProcessing? = null

    private val _snapshot = MutableStateFlow(EngineSnapshot())
    val snapshot: StateFlow<EngineSnapshot> = _snapshot.asStateFlow()

    fun startGlobal() {
        synchronized(lock) {
            if (globalEffect == null) {
                try {
                    val dp = createDynamicsProcessing(0)
                    globalEffect = dp
                    applyCurrentToEffect(dp, _snapshot.value)
                    updateStatus(globalOk = true, err = null)
                } catch (e: Exception) {
                    updateStatus(
                        globalOk = false,
                        err = "系统全局 Session 0 受限，已自动启用「音乐 App 会话追踪」模式 (${e.message})"
                    )
                }
            } else {
                applyCurrentToEffect(globalEffect!!, _snapshot.value)
                updateStatus(globalOk = true, err = null)
            }
        }
    }

    fun attachSession(sessionId: Int) {
        if (sessionId <= 0) return
        synchronized(lock) {
            if (sessions.containsKey(sessionId)) {
                applyCurrentToEffect(sessions[sessionId]!!, _snapshot.value)
                return
            }
            try {
                val dp = createDynamicsProcessing(sessionId)
                sessions[sessionId] = dp
                applyCurrentToEffect(dp, _snapshot.value)
                updateStatus(globalOk = globalEffect != null, err = null)
            } catch (_: Exception) {
                // Some restricted system sessions refuse external AudioEffects; ignore cleanly
            }
        }
    }

    fun detachSession(sessionId: Int) {
        synchronized(lock) {
            sessions.remove(sessionId)?.let { dp ->
                try {
                    dp.enabled = false
                    dp.release()
                } catch (_: Exception) {}
            }
            updateStatus(globalOk = globalEffect != null, err = _snapshot.value.lastError)
        }
    }

    fun releaseAll() {
        synchronized(lock) {
            globalEffect?.let {
                try { it.enabled = false; it.release() } catch (_: Exception) {}
            }
            globalEffect = null
            sessions.values.forEach {
                try { it.enabled = false; it.release() } catch (_: Exception) {}
            }
            sessions.clear()
            updateStatus(globalOk = false, err = null)
        }
    }

    fun setBypass(bypass: Boolean) {
        val next = _snapshot.value.copy(bypass = bypass)
        commitSnapshot(next)
    }

    fun switchSlot(slot: String) {
        val next = _snapshot.value.copy(activeSlot = if (slot == "B") "B" else "A")
        commitSnapshot(next)
    }

    fun updateActiveProfile(profile: TuningProfile) {
        val cur = _snapshot.value
        val next = if (cur.activeSlot == "A") cur.copy(slotA = profile) else cur.copy(slotB = profile)
        commitSnapshot(next)
    }

    fun loadProfileToSlot(profile: TuningProfile, slot: String) {
        val cur = _snapshot.value
        val next = if (slot == "B") cur.copy(slotB = profile) else cur.copy(slotA = profile)
        commitSnapshot(next)
    }

    private fun commitSnapshot(raw: EngineSnapshot) {
        val pre = BiquadMath.effectivePreampDb(raw.activeProfile)
        val updated = raw.copy(effectivePreampDb = pre)
        _snapshot.value = updated
        synchronized(lock) {
            globalEffect?.let { applyCurrentToEffect(it, updated) }
            sessions.values.forEach { applyCurrentToEffect(it, updated) }
        }
    }

    private fun createDynamicsProcessing(sessionId: Int): DynamicsProcessing {
        val bandCount = BiquadMath.DP_BAND_CUTOFFS_HZ.size
        val config = DynamicsProcessing.Config.Builder(
            DynamicsProcessing.VARIANT_FAVOR_FREQUENCY_RESOLUTION,
            2,      // stereo
            true,   // preEqInUse
            bandCount,
            false,  // mbcInUse
            0,
            false,  // postEqInUse
            0,
            true    // limiterInUse (Clip Guard)
        ).build()

        val dp = DynamicsProcessing(0, sessionId, config)
        val eq = DynamicsProcessing.Eq(true, true, bandCount)
        for (i in 0 until bandCount) {
            eq.getBand(i).apply {
                isEnabled = true
                cutoffFrequency = BiquadMath.DP_BAND_CUTOFFS_HZ[i]
                gain = 0f
            }
        }
        dp.setPreEqAllChannelsTo(eq)

        val limiter = DynamicsProcessing.Limiter(
            true,   // inUse
            true,   // enabled
            0,      // linkGroup (stereo linked!)
            1.0f,   // attackTime ms
            80.0f,  // releaseTime ms
            10.0f,  // ratio (brickwall)
            -0.3f,  // threshold dB
            0.0f    // postGain dB
        )
        dp.setLimiterAllChannelsTo(limiter)
        dp.enabled = true
        return dp
    }

    private fun applyCurrentToEffect(dp: DynamicsProcessing, st: EngineSnapshot) {
        try {
            if (st.bypass) {
                dp.enabled = false
                return
            }
            val prof = st.activeProfile
            val gains = BiquadMath.projectTo31BandsDb(prof.bands)
            val eq = DynamicsProcessing.Eq(true, true, gains.size)
            for (i in gains.indices) {
                eq.getBand(i).apply {
                    isEnabled = true
                    cutoffFrequency = BiquadMath.DP_BAND_CUTOFFS_HZ[i]
                    gain = gains[i]
                }
            }
            dp.setPreEqAllChannelsTo(eq)
            dp.setInputGainAllChannelsTo(st.effectivePreampDb.toFloat())

            val lim = DynamicsProcessing.Limiter(
                true,
                prof.limiterEnabled,
                0,
                1.0f,
                80.0f,
                10.0f,
                prof.limiterCeilingDb.toFloat(),
                0.0f
            )
            dp.setLimiterAllChannelsTo(lim)
            dp.enabled = true
        } catch (_: Exception) {
            // Effect may have been invalidated when audio output switched
        }
    }

    private fun updateStatus(globalOk: Boolean, err: String?) {
        val count = sessions.size
        val text = when {
            globalOk && count > 0 -> "全系统 31段 生效中 · 已同步 $count 个音乐会话"
            globalOk -> "全系统 31段 生效中 · USB小尾巴/有线耳机直通"
            count > 0 -> "会话模式生效中 · 已接管 $count 个播放 App"
            else -> "等待音乐播放（打开网易云/QQ音乐/B站即自动接管）"
        }
        _snapshot.value = _snapshot.value.copy(
            globalAttached = globalOk,
            activeSessionIds = sessions.keys.toSet(),
            statusText = text,
            lastError = err,
        )
    }
}
