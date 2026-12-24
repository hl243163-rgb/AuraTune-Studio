package com.auratune.hifi.dsp

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread
import kotlin.math.*
import kotlin.random.Random

enum class ToneMode(val label: String) {
    AUDITION_LOOP("内置 Hi-Fi 试音曲"),
    SINE("手动正弦扫频"),
    PINK_NOISE("粉红噪声"),
}

/** Low-latency 48kHz stereo AudioTrack generator routed straight through AuraAudioEngine. */
class ToneGenerator {

    private val running = AtomicBoolean(false)
    @Volatile var mode: ToneMode = ToneMode.AUDITION_LOOP
    @Volatile var freqHz: Double = 1000.0
    @Volatile var levelDb: Double = -18.0

    private var worker: Thread? = null
    private var trackSessionId: Int = -1

    val isPlaying: Boolean get() = running.get()

    fun start() {
        if (running.getAndSet(true)) return
        worker = thread(name = "AuraToneGen", isDaemon = true) {
            val sr = 48000
            val bufSamples = 1024
            val minBytes = AudioTrack.getMinBufferSize(
                sr,
                AudioFormat.CHANNEL_OUT_STEREO,
                AudioFormat.ENCODING_PCM_FLOAT
            ).coerceAtLeast(bufSamples * 8)

            val track = AudioTrack.Builder()
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build()
                )
                .setAudioFormat(
                    AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
                        .setSampleRate(sr)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
                        .build()
                )
                .setBufferSizeInBytes(minBytes)
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build()

            trackSessionId = track.audioSessionId
            // Explicitly attach AuraAudioEngine to our own AudioTrack session so EQ is 100% audible!
            AuraAudioEngine.attachSession(trackSessionId)
            track.play()

            val out = FloatArray(bufSamples * 2)
            var phase = 0.0
            var sampleIdx = 0L
            val pinkL = DoubleArray(7)
            val pinkR = DoubleArray(7)

            val bassFreqs = doubleArrayOf(43.65, 41.20, 36.71, 32.70)
            val chords = arrayOf(
                doubleArrayOf(174.61, 220.0, 261.63, 329.63, 392.0),
                doubleArrayOf(164.81, 196.0, 246.94, 293.66, 392.0),
                doubleArrayOf(146.83, 174.61, 220.0, 261.63, 329.63),
                doubleArrayOf(130.81, 164.81, 196.0, 246.94, 392.0),
            )

            try {
                while (running.get()) {
                    val gain = 10.0.pow(levelDb.coerceIn(-48.0, -3.0) / 20.0)
                    when (mode) {
                        ToneMode.SINE -> {
                            val inc = 2.0 * PI * freqHz.coerceIn(20.0, 20000.0) / sr
                            for (i in 0 until bufSamples) {
                                val s = (sin(phase) * gain).toFloat()
                                phase = (phase + inc) % (2.0 * PI)
                                out[i * 2] = s
                                out[i * 2 + 1] = s
                            }
                        }
                        ToneMode.PINK_NOISE -> {
                            for (i in 0 until bufSamples) {
                                val wl = (Random.nextDouble() * 2.0 - 1.0) * 0.25
                                val wr = (Random.nextDouble() * 2.0 - 1.0) * 0.25
                                val l = stepPink(pinkL, wl) * gain
                                val r = stepPink(pinkR, wr) * gain
                                out[i * 2] = l.toFloat()
                                out[i * 2 + 1] = r.toFloat()
                            }
                        }
                        ToneMode.AUDITION_LOOP -> {
                            val loopGain = gain * 2.2
                            for (i in 0 until bufSamples) {
                                val t = (sampleIdx % (sr * 8L)).toDouble() / sr
                                sampleIdx++
                                val bar = (t / 2.0).toInt().coerceIn(0, 3)
                                val barT = t % 2.0
                                val fb = bassFreqs[bar]
                                val bassEnv = exp(-barT * 1.2) * min(barT / 0.015, 1.0)
                                val sub = (0.34 * sin(2.0 * PI * fb * t) + 0.14 * sin(4.0 * PI * fb * t)) * bassEnv

                                val chordEnv = exp(-barT * 0.78) * min(barT / 0.025, 1.0)
                                var padL = 0.0
                                var padR = 0.0
                                val ch = chords[bar]
                                for (k in ch.indices) {
                                    val v = 0.075 * sin(2.0 * PI * ch[k] * t) * chordEnv
                                    val pan = (k - 2) * 0.25
                                    padL += v * (0.5 * (1.0 - pan))
                                    padR += v * (0.5 * (1.0 + pan))
                                }

                                val stepIdx = (t / 0.25).toInt()
                                val stepT = t % 0.25
                                val pFreq = ch[stepIdx % 5] * 2.0
                                val pEnv = exp(-stepT * 14.0) * min(stepT / 0.004, 1.0)
                                val pluck = (0.09 * sin(2.0 * PI * pFreq * t) + 0.035 * sin(4.0 * PI * pFreq * t)) * pEnv
                                val isLeft = (stepIdx % 2) == 0
                                val pL = pluck * if (isLeft) 0.85 else 0.15
                                val pR = pluck * if (isLeft) 0.15 else 0.85

                                out[i * 2] = ((sub + padL + pL) * loopGain).coerceIn(-0.98, 0.98).toFloat()
                                out[i * 2 + 1] = ((sub + padR + pR) * loopGain).coerceIn(-0.98, 0.98).toFloat()
                            }
                        }
                    }
                    track.write(out, 0, out.size, AudioTrack.WRITE_BLOCKING)
                }
            } finally {
                try {
                    track.stop()
                    track.release()
                } catch (_: Exception) {}
                AuraAudioEngine.detachSession(trackSessionId)
                trackSessionId = -1
            }
        }
    }

    fun stop() {
        running.set(false)
        worker = null
    }

    private fun stepPink(b: DoubleArray, w: Double): Double {
        b[0] = 0.99886 * b[0] + w * 0.0555179
        b[1] = 0.99332 * b[1] + w * 0.0750759
        b[2] = 0.96900 * b[2] + w * 0.1538520
        b[3] = 0.86650 * b[3] + w * 0.3104856
        b[4] = 0.55000 * b[4] + w * 0.5329522
        b[5] = -0.7616 * b[5] - w * 0.0168980
        val out = (b[0] + b[1] + b[2] + b[3] + b[4] + b[5] + b[6] + w * 0.5362) * 0.20
        b[6] = w * 0.115926
        return out
    }
}
