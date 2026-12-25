package com.auratune.hifi.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.auratune.hifi.dsp.BiquadMath
import com.auratune.hifi.dsp.PeqBand
import kotlin.math.hypot
import kotlin.math.log10
import kotlin.math.pow
import kotlin.math.round

private const val MIN_F = 20.0
private const val MAX_F = 20000.0
private const val MIN_DB = -18.0
private const val MAX_DB = 18.0
private val LOG_MIN = log10(MIN_F)
private val LOG_MAX = log10(MAX_F)

@Composable
fun PeqCurveCanvas(
    bands: List<PeqBand>,
    selectedBandId: String?,
    effectivePreampDb: Double,
    bypass: Boolean,
    sweepFreqHz: Double? = null,
    onSelectBand: (String) -> Unit,
    onDragBand: (String, Double, Double) -> Unit,
    modifier: Modifier = Modifier,
) {
    var draggingId by remember { mutableStateOf<String?>(null) }
    val totalCurve = remember(bands) { BiquadMath.evaluateTotalCurveDb(bands) }
    val selectedBand = bands.find { it.id == selectedBandId }

    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(210.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(
                Brush.verticalGradient(listOf(Color(0xFF131820), Color(0xFF0B0E12)))
            )
            .border(1.dp, AuraColors.Border, RoundedCornerShape(12.dp))
    ) {
        Canvas(
            modifier = Modifier
                .fillMaxSize()
                .pointerInput(bands) {
                    val padL = 28f
                    val padR = 18f
                    val padT = 26f
                    val padB = 20f
                    val pw = (size.width - padL - padR).coerceAtLeast(10f)
                    val ph = (size.height - padT - padB).coerceAtLeast(10f)

                    fun fToX(f: Double): Float {
                        val lf = log10(f.coerceIn(MIN_F, MAX_F))
                        return padL + ((lf - LOG_MIN) / (LOG_MAX - LOG_MIN)).toFloat() * pw
                    }

                    fun dbToY(db: Double): Float {
                        val c = db.coerceIn(MIN_DB, MAX_DB)
                        return padT + ((MAX_DB - c) / (MAX_DB - MIN_DB)).toFloat() * ph
                    }

                    fun xToF(x: Float): Double {
                        val n = ((x - padL) / pw).coerceIn(0f, 1f)
                        return 10.0.pow(LOG_MIN + n * (LOG_MAX - LOG_MIN))
                    }

                    fun yToDb(y: Float): Double {
                        val n = ((y - padT) / ph).coerceIn(0f, 1f)
                        return MAX_DB - n * (MAX_DB - MIN_DB)
                    }

                    fun findNearest(pos: Offset): PeqBand? {
                        var best: PeqBand? = null
                        var bestD = 54f
                        for (b in bands) {
                            val d = hypot(pos.x - fToX(b.freq), pos.y - dbToY(b.gainDb))
                            if (d < bestD) {
                                bestD = d
                                best = b
                            }
                        }
                        return best
                    }

                    detectDragGestures(
                        onDragStart = { start ->
                            val hit = findNearest(start)
                            if (hit != null) {
                                draggingId = hit.id
                                onSelectBand(hit.id)
                            }
                        },
                        onDragEnd = { draggingId = null },
                        onDragCancel = { draggingId = null },
                        onDrag = { change, _ ->
                            val id = draggingId ?: return@detectDragGestures
                            change.consume()
                            val nf = round(xToF(change.position.x))
                            val ng = round(yToDb(change.position.y) * 10.0) / 10.0
                            onDragBand(id, nf, ng)
                        }
                    )
                }
                .pointerInput(bands) {
                    val padL = 28f
                    val padR = 18f
                    val padT = 26f
                    val padB = 20f
                    val pw = (size.width - padL - padR).coerceAtLeast(10f)
                    val ph = (size.height - padT - padB).coerceAtLeast(10f)

                    fun fToX(f: Double): Float =
                        padL + ((log10(f.coerceIn(MIN_F, MAX_F)) - LOG_MIN) / (LOG_MAX - LOG_MIN)).toFloat() * pw

                    fun dbToY(db: Double): Float =
                        padT + ((MAX_DB - db.coerceIn(MIN_DB, MAX_DB)) / (MAX_DB - MIN_DB)).toFloat() * ph

                    detectTapGestures { offset ->
                        var best: PeqBand? = null
                        var bestD = 56f
                        for (b in bands) {
                            val d = hypot(offset.x - fToX(b.freq), offset.y - dbToY(b.gainDb))
                            if (d < bestD) {
                                bestD = d
                                best = b
                            }
                        }
                        best?.let { onSelectBand(it.id) }
                    }
                }
        ) {
            val padL = 28f
            val padR = 18f
            val padT = 26f
            val padB = 20f
            val pw = (size.width - padL - padR).coerceAtLeast(10f)
            val ph = (size.height - padT - padB).coerceAtLeast(10f)

            fun fToX(f: Double): Float {
                val lf = log10(f.coerceIn(MIN_F, MAX_F))
                return padL + ((lf - LOG_MIN) / (LOG_MAX - LOG_MIN)).toFloat() * pw
            }

            fun dbToY(db: Double): Float {
                val c = db.coerceIn(MIN_DB, MAX_DB)
                return padT + ((MAX_DB - c) / (MAX_DB - MIN_DB)).toFloat() * ph
            }

            val zeroY = dbToY(0.0)

            // 1. Horizontal dB Gridlines
            for (db in listOf(12.0, 6.0, 0.0, -6.0, -12.0)) {
                val y = dbToY(db)
                drawLine(
                    color = if (db == 0.0) Color(0x38FFFFFF) else Color(0x12FFFFFF),
                    start = Offset(padL, y),
                    end = Offset(padL + pw, y),
                    strokeWidth = if (db == 0.0) 1.6f else 1f
                )
            }

            // 2. Logarithmic Frequency Gridlines
            for (f in listOf(30.0, 60.0, 100.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0)) {
                val x = fToX(f)
                val major = f == 100.0 || f == 1000.0 || f == 8000.0
                drawLine(
                    color = if (major) Color(0x22FFFFFF) else Color(0x0EFFFFFF),
                    start = Offset(x, padT),
                    end = Offset(x, padT + ph),
                    strokeWidth = 1f
                )
            }

            // 3. Selected band bell fill
            if (selectedBand != null && selectedBand.enabled && !bypass) {
                val bellPath = Path().apply {
                    moveTo(padL, zeroY)
                    for (f in BiquadMath.PLOT_FREQS_HZ) {
                        val db = BiquadMath.evaluateBandDb(selectedBand, f)
                        lineTo(fToX(f), dbToY(db))
                    }
                    lineTo(padL + pw, zeroY)
                    close()
                }
                drawPath(bellPath, color = Color(0x286CB6F8))
            }

            // 4. Auto-Preamp dashed headroom indicator
            if (!bypass && effectivePreampDb < -0.1) {
                val py = dbToY(effectivePreampDb)
                drawLine(
                    color = Color(0x8834D399),
                    start = Offset(padL, py),
                    end = Offset(padL + pw, py),
                    strokeWidth = 1.5f,
                    pathEffect = PathEffect.dashPathEffect(floatArrayOf(10f, 8f), 0f)
                )
            }

            // 5. Combined Total EQ Curve
            val linePath = Path()
            val fillPath = Path()
            BiquadMath.PLOT_FREQS_HZ.forEachIndexed { idx, f ->
                val x = fToX(f)
                val y = dbToY(totalCurve[idx])
                if (idx == 0) {
                    linePath.moveTo(x, y)
                    fillPath.moveTo(x, zeroY)
                    fillPath.lineTo(x, y)
                } else {
                    linePath.lineTo(x, y)
                    fillPath.lineTo(x, y)
                }
            }
            fillPath.lineTo(padL + pw, zeroY)
            fillPath.close()

            drawPath(
                fillPath,
                color = if (bypass) Color(0x1094A3B8) else Color(0x226CB6F8)
            )
            drawPath(
                linePath,
                color = if (bypass) Color(0xFF64748B) else Color(0xFFB2DCFF),
                style = Stroke(width = 4.2f, cap = StrokeCap.Round)
            )

            // 6. Live Sweep Crosshair
            if (sweepFreqHz != null && sweepFreqHz in MIN_F..MAX_F) {
                val sx = fToX(sweepFreqHz)
                drawLine(
                    color = AuraColors.Cyan,
                    start = Offset(sx, padT),
                    end = Offset(sx, padT + ph),
                    strokeWidth = 2.6f
                )
            }

            // 7. Draggable Band Control Nodes
            bands.forEach { b ->
                val bx = fToX(b.freq)
                val by = dbToY(b.gainDb)
                val isSel = b.id == selectedBandId
                val active = b.enabled && !bypass
                if (isSel) {
                    drawCircle(
                        color = Color(0x3A6CB6F8),
                        radius = 24f,
                        center = Offset(bx, by)
                    )
                }
                drawCircle(
                    color = when {
                        !active -> Color(0xFF20252F)
                        isSel -> Color(0xFFCDE7FF)
                        else -> Color(0xFF12161D)
                    },
                    radius = if (isSel) 14f else 11f,
                    center = Offset(bx, by)
                )
                drawCircle(
                    color = if (!active) Color(0xFF4B5563) else if (isSel) Color(0xFFFFFFFF) else AuraColors.Gold,
                    radius = if (isSel) 14f else 11f,
                    center = Offset(bx, by),
                    style = Stroke(width = 3f)
                )
            }
        }

        // Top HUD readouts
        Text(
            text = if (selectedBand != null) {
                "${selectedBand.type.code} · ${selectedBand.freq.toInt()}Hz · ${"%+.1f".format(selectedBand.gainDb)}dB · Q ${"%.2f".format(selectedBand.q)}"
            } else {
                "拖动圆点实时调音"
            },
            color = AuraColors.Gold,
            fontSize = 11.sp,
            fontFamily = FontFamily.Monospace,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier
                .align(Alignment.TopStart)
                .padding(horizontal = 10.dp, vertical = 5.dp)
        )

        Text(
            text = "Preamp ${"%.1f".format(effectivePreampDb)} dB",
            color = AuraColors.Emerald,
            fontSize = 10.5.sp,
            fontFamily = FontFamily.Monospace,
            modifier = Modifier
                .align(Alignment.TopEnd)
                .padding(horizontal = 10.dp, vertical = 5.dp)
        )

        // Bottom Frequency Labels
        Text(
            text = "20       100        500        1k         4k        10k      20k",
            color = AuraColors.TextMuted,
            fontSize = 9.5.sp,
            fontFamily = FontFamily.Monospace,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = 2.dp)
        )
    }
}
