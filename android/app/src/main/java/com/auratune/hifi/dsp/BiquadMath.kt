package com.auratune.hifi.dsp

import kotlin.math.*

enum class FilterType(val code: String, val label: String) {
    PK("PK", "峰值"),
    LSQ("LSQ", "低搁架"),
    HSQ("HSQ", "高搁架"),
    NO("NO", "陷波"),
    HPQ("HPQ", "高通"),
    LPQ("LPQ", "低通");

    companion object {
        fun fromApoCode(raw: String): FilterType = when (raw.uppercase()) {
            "LSC", "LSQ", "LS" -> LSQ
            "HSC", "HSQ", "HS" -> HSQ
            "NO" -> NO
            "HPQ", "HP" -> HPQ
            "LPQ", "LP" -> LPQ
            else -> PK
        }
    }
}

data class PeqBand(
    val id: String,
    val enabled: Boolean = true,
    val type: FilterType = FilterType.PK,
    val freq: Double = 1000.0,
    val gainDb: Double = 0.0,
    val q: Double = 1.41,
)

data class TuningProfile(
    val id: String,
    val name: String,
    val category: String,
    val description: String,
    val isPure: Boolean = true,
    val bands: List<PeqBand>,
    val autoPreamp: Boolean = true,
    val manualPreampDb: Double = 0.0,
    val limiterEnabled: Boolean = true,
    val limiterCeilingDb: Double = -0.3,
)

object BiquadMath {

    /** 31-band ISO/log cutoff upper bounds (Hz) for Android DynamicsProcessing Pre-EQ. */
    val DP_BAND_CUTOFFS_HZ: FloatArray = floatArrayOf(
        25f, 32f, 40f, 50f, 63f, 80f, 100f, 125f, 160f, 200f,
        250f, 315f, 400f, 500f, 630f, 800f, 1000f, 1250f, 1600f, 2000f,
        2500f, 3150f, 4000f, 5000f, 6300f, 8000f, 10000f, 12500f, 15000f, 18000f,
        20000f
    )

    /** Geometric center frequency of each of the 31 DynamicsProcessing bands. */
    val DP_BAND_CENTERS_HZ: DoubleArray = DoubleArray(DP_BAND_CUTOFFS_HZ.size) { i ->
        val lo = if (i == 0) 20.0 else DP_BAND_CUTOFFS_HZ[i - 1].toDouble()
        val hi = DP_BAND_CUTOFFS_HZ[i].toDouble()
        sqrt(lo * hi)
    }

    /** Dense 160-point logarithmic grid (20 Hz .. 20 kHz) for crisp UI curve plotting. */
    val PLOT_FREQS_HZ: DoubleArray = DoubleArray(160) { i ->
        val t = i.toDouble() / 159.0
        20.0 * (1000.0).pow(t)
    }

    data class BiquadCoeffs(
        val b0: Double, val b1: Double, val b2: Double,
        val a1: Double, val a2: Double
    )

    fun designBiquad(band: PeqBand, fs: Double = 48000.0): BiquadCoeffs {
        if (!band.enabled) return BiquadCoeffs(1.0, 0.0, 0.0, 0.0, 0.0)
        if ((band.type == FilterType.PK || band.type == FilterType.LSQ || band.type == FilterType.HSQ) &&
            abs(band.gainDb) < 1e-5
        ) {
            return BiquadCoeffs(1.0, 0.0, 0.0, 0.0, 0.0)
        }

        val fc = band.freq.coerceIn(10.0, fs * 0.48)
        val q = band.q.coerceIn(0.15, 20.0)
        val gDb = band.gainDb.coerceIn(-24.0, 24.0)

        val w0 = 2.0 * PI * fc / fs
        val cosW0 = cos(w0)
        val sinW0 = sin(w0)
        val alpha = sinW0 / (2.0 * q)
        val aLin = 10.0.pow(gDb / 40.0)

        val b0: Double; val b1: Double; val b2: Double
        val a0: Double; val a1: Double; val a2: Double

        when (band.type) {
            FilterType.PK -> {
                b0 = 1.0 + alpha * aLin
                b1 = -2.0 * cosW0
                b2 = 1.0 - alpha * aLin
                a0 = 1.0 + alpha / aLin
                a1 = -2.0 * cosW0
                a2 = 1.0 - alpha / aLin
            }
            FilterType.LSQ -> {
                val twoSqrtAAlpha = 2.0 * sqrt(aLin) * alpha
                b0 = aLin * ((aLin + 1.0) - (aLin - 1.0) * cosW0 + twoSqrtAAlpha)
                b1 = 2.0 * aLin * ((aLin - 1.0) - (aLin + 1.0) * cosW0)
                b2 = aLin * ((aLin + 1.0) - (aLin - 1.0) * cosW0 - twoSqrtAAlpha)
                a0 = (aLin + 1.0) + (aLin - 1.0) * cosW0 + twoSqrtAAlpha
                a1 = -2.0 * ((aLin - 1.0) + (aLin + 1.0) * cosW0)
                a2 = (aLin + 1.0) + (aLin - 1.0) * cosW0 - twoSqrtAAlpha
            }
            FilterType.HSQ -> {
                val twoSqrtAAlpha = 2.0 * sqrt(aLin) * alpha
                b0 = aLin * ((aLin + 1.0) + (aLin - 1.0) * cosW0 + twoSqrtAAlpha)
                b1 = -2.0 * aLin * ((aLin - 1.0) + (aLin + 1.0) * cosW0)
                b2 = aLin * ((aLin + 1.0) + (aLin - 1.0) * cosW0 - twoSqrtAAlpha)
                a0 = (aLin + 1.0) - (aLin - 1.0) * cosW0 + twoSqrtAAlpha
                a1 = 2.0 * ((aLin - 1.0) - (aLin + 1.0) * cosW0)
                a2 = (aLin + 1.0) - (aLin - 1.0) * cosW0 - twoSqrtAAlpha
            }
            FilterType.NO -> {
                b0 = 1.0; b1 = -2.0 * cosW0; b2 = 1.0
                a0 = 1.0 + alpha; a1 = -2.0 * cosW0; a2 = 1.0 - alpha
            }
            FilterType.HPQ -> {
                b0 = (1.0 + cosW0) * 0.5; b1 = -(1.0 + cosW0); b2 = (1.0 + cosW0) * 0.5
                a0 = 1.0 + alpha; a1 = -2.0 * cosW0; a2 = 1.0 - alpha
            }
            FilterType.LPQ -> {
                b0 = (1.0 - cosW0) * 0.5; b1 = 1.0 - cosW0; b2 = (1.0 - cosW0) * 0.5
                a0 = 1.0 + alpha; a1 = -2.0 * cosW0; a2 = 1.0 - alpha
            }
        }

        val inv = 1.0 / a0
        return BiquadCoeffs(b0 * inv, b1 * inv, b2 * inv, a1 * inv, a2 * inv)
    }

    fun evaluateBandDb(band: PeqBand, freqHz: Double, fs: Double = 48000.0): Double {
        val c = designBiquad(band, fs)
        val w = 2.0 * PI * freqHz / fs
        val cos1 = cos(-w); val sin1 = sin(-w)
        val cos2 = cos(-2.0 * w); val sin2 = sin(-2.0 * w)

        val numRe = c.b0 + c.b1 * cos1 + c.b2 * cos2
        val numIm = c.b1 * sin1 + c.b2 * sin2
        val denRe = 1.0 + c.a1 * cos1 + c.a2 * cos2
        val denIm = c.a1 * sin1 + c.a2 * sin2

        val mag2 = (numRe * numRe + numIm * numIm) / max(denRe * denRe + denIm * denIm, 1e-24)
        return 10.0 * log10(max(mag2, 1e-18))
    }

    fun evaluateTotalCurveDb(
        bands: List<PeqBand>,
        freqs: DoubleArray = PLOT_FREQS_HZ,
        fs: Double = 48000.0
    ): DoubleArray {
        val active = bands.filter { it.enabled }
        val coeffs = active.map { designBiquad(it, fs) }
        return DoubleArray(freqs.size) { idx ->
            val w = 2.0 * PI * freqs[idx] / fs
            val cos1 = cos(-w); val sin1 = sin(-w)
            val cos2 = cos(-2.0 * w); val sin2 = sin(-2.0 * w)
            var totalDb = 0.0
            for (c in coeffs) {
                val numRe = c.b0 + c.b1 * cos1 + c.b2 * cos2
                val numIm = c.b1 * sin1 + c.b2 * sin2
                val denRe = 1.0 + c.a1 * cos1 + c.a2 * cos2
                val denIm = c.a1 * sin1 + c.a2 * sin2
                val mag2 = (numRe * numRe + numIm * numIm) / max(denRe * denRe + denIm * denIm, 1e-24)
                totalDb += 10.0 * log10(max(mag2, 1e-18))
            }
            totalDb
        }
    }

    fun effectivePreampDb(profile: TuningProfile, fs: Double = 48000.0): Double {
        if (!profile.autoPreamp) return profile.manualPreampDb.coerceIn(-20.0, 6.0)
        val curve = evaluateTotalCurveDb(profile.bands, PLOT_FREQS_HZ, fs)
        val peakBoost = curve.maxOrNull() ?: 0.0
        return if (peakBoost > 0.0) -(peakBoost + 0.5) else 0.0
    }

    /** Project exact parametric EQ onto the 31 DynamicsProcessing bands (in dB). */
    fun projectTo31BandsDb(bands: List<PeqBand>, fs: Double = 48000.0): FloatArray {
        val raw = evaluateTotalCurveDb(bands, DP_BAND_CENTERS_HZ, fs)
        return FloatArray(raw.size) { i -> raw[i].coerceIn(-18.0, 18.0).toFloat() }
    }

    private val APO_LINE = Regex(
        """Filter\s+\d+\s*:\s*(ON|OFF)\s+(PK|LSC|LSQ|LS|HSC|HSQ|HS|LPQ|LP|HPQ|HP|NO)\s+Fc\s+([\d.]+)\s*Hz(?:\s+Gain\s+([+-]?[\d.]+)\s*dB)?(?:\s+Q\s+([\d.]+))?""",
        RegexOption.IGNORE_CASE
    )
    private val PREAMP_LINE = Regex("""Preamp\s*:\s*([+-]?[\d.]+)\s*dB""", RegexOption.IGNORE_CASE)

    fun parseEqualizerApo(text: String): Pair<Double?, List<PeqBand>> {
        val preamp = PREAMP_LINE.find(text)?.groupValues?.get(1)?.toDoubleOrNull()
        val bands = APO_LINE.findAll(text).mapIndexed { i, m ->
            PeqBand(
                id = "imp${i + 1}",
                enabled = m.groupValues[1].equals("ON", ignoreCase = true),
                type = FilterType.fromApoCode(m.groupValues[2]),
                freq = (m.groupValues[3].toDoubleOrNull() ?: 1000.0).coerceIn(20.0, 20000.0),
                gainDb = (m.groupValues[4].toDoubleOrNull() ?: 0.0).coerceIn(-18.0, 18.0),
                q = (m.groupValues[5].toDoubleOrNull() ?: 1.41).coerceIn(0.2, 18.0),
            )
        }.take(20).toList()
        return preamp to bands
    }

    fun exportEqualizerApo(profile: TuningProfile): String {
        val pre = effectivePreampDb(profile)
        val sb = StringBuilder()
        sb.appendLine("# AuraTune Hi-Fi Android Export")
        sb.appendLine("# Profile: ${profile.name}")
        sb.appendLine("Preamp: ${"%.2f".format(pre)} dB")
        profile.bands.forEachIndexed { i, b ->
            val st = if (b.enabled) "ON" else "OFF"
            val apoType = when (b.type) {
                FilterType.LSQ -> "LSC"
                FilterType.HSQ -> "HSC"
                else -> b.type.code
            }
            sb.appendLine("Filter ${i + 1}: $st $apoType Fc ${"%.1f".format(b.freq)} Hz Gain ${"%+.2f".format(b.gainDb)} dB Q ${"%.2f".format(b.q)}")
        }
        return sb.toString()
    }
}
