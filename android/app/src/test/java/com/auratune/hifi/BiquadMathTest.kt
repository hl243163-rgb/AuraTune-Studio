package com.auratune.hifi.dsp

import org.junit.Assert.*
import org.junit.Test
import kotlin.math.abs

class BiquadMathTest {

    @Test
    fun peakingFilterHasExactGainAtCenterFrequency() {
        val band = PeqBand("b1", true, FilterType.PK, freq = 1000.0, gainDb = 6.0, q = 1.41)
        val gainAt1k = BiquadMath.evaluateBandDb(band, 1000.0, 48000.0)
        assertTrue("Expected ~6.0 dB, got $gainAt1k", abs(gainAt1k - 6.0) < 0.05)
    }

    @Test
    fun autoPreampPreventsPositivePeakClipping() {
        val prof = TuningProfile(
            id = "t",
            name = "Test",
            category = "Test",
            description = "",
            bands = listOf(PeqBand("b1", true, FilterType.PK, 1000.0, 5.0, 1.41)),
            autoPreamp = true
        )
        val pre = BiquadMath.effectivePreampDb(prof)
        assertTrue("Expected <= -5.4 dB, got $pre", pre <= -5.4)
    }

    @Test
    fun apoExportAndParseRoundtrip() {
        val prof = PresetsRepository.builtinPresets.first()
        val txt = BiquadMath.exportEqualizerApo(prof)
        val (pre, bands) = BiquadMath.parseEqualizerApo(txt)
        assertNotNull(pre)
        assertEquals(prof.bands.size, bands.size)
        assertEquals(prof.bands[0].type, bands[0].type)
    }
}
