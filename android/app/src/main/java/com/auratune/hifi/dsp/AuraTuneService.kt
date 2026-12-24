package com.auratune.hifi.dsp

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.media.audiofx.AudioEffect
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.auratune.hifi.MainActivity

/** Receives Android system broadcasts whenever any music/video app opens an audio playback session. */
class AudioSessionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        val sessionId = intent.getIntExtra(AudioEffect.EXTRA_AUDIO_SESSION, -1)
        if (sessionId <= 0) return

        when (action) {
            AudioEffect.ACTION_OPEN_AUDIO_EFFECT_CONTROL_SESSION -> {
                AuraAudioEngine.attachSession(sessionId)
            }
            AudioEffect.ACTION_CLOSE_AUDIO_EFFECT_CONTROL_SESSION -> {
                AuraAudioEngine.detachSession(sessionId)
            }
        }
    }
}

/** Persistent Foreground Service keeping 31-band DynamicsProcessing alive with screen off. */
class AuraTuneService : Service() {

    private var dynamicReceiver: AudioSessionReceiver? = null

    override fun onCreate() {
        super.onCreate()
        createChannel()
        val notif = buildNotification("AuraTune Hi-Fi 调音引擎运行中")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
            startForeground(NOTIF_ID, notif)
        }

        val filter = IntentFilter().apply {
            addAction(AudioEffect.ACTION_OPEN_AUDIO_EFFECT_CONTROL_SESSION)
            addAction(AudioEffect.ACTION_CLOSE_AUDIO_EFFECT_CONTROL_SESSION)
        }
        dynamicReceiver = AudioSessionReceiver()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(dynamicReceiver, filter, RECEIVER_EXPORTED)
        } else {
            @Suppress("DEPRECATION")
            registerReceiver(dynamicReceiver, filter)
        }

        AuraAudioEngine.startGlobal()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            AuraAudioEngine.releaseAll()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        val st = AuraAudioEngine.snapshot.value
        val nm = getSystemService(NotificationManager::class.java)
        val title = if (st.bypass) "AuraTune 已直通 (BYPASS)" else "AuraTune · ${st.activeProfile.name}"
        nm?.notify(NOTIF_ID, buildNotification(title))
        return START_STICKY
    }

    override fun onDestroy() {
        dynamicReceiver?.let {
            try { unregisterReceiver(it) } catch (_: Exception) {}
        }
        dynamicReceiver = null
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun createChannel() {
        val mgr = getSystemService(NotificationManager::class.java) ?: return
        val ch = NotificationChannel(
            CHANNEL_ID,
            "AuraTune Hi-Fi 后台调音服务",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "保持 31 段 Hi-Fi 均衡器在锁屏和后台听歌时稳定生效"
            setShowBadge(false)
        }
        mgr.createNotificationChannel(ch)
    }

    private fun buildNotification(text: String): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("AuraTune Hi-Fi")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_lock_silent_mode_off)
            .setOngoing(true)
            .setContentIntent(openIntent)
            .build()
    }

    companion object {
        const val CHANNEL_ID = "auratune_dsp_channel"
        const val NOTIF_ID = 1042
        const val ACTION_STOP = "com.auratune.hifi.ACTION_STOP"

        fun start(context: Context) {
            val i = Intent(context, AuraTuneService::class.java)
            context.startForegroundService(i)
        }

        fun stop(context: Context) {
            val i = Intent(context, AuraTuneService::class.java).apply { action = ACTION_STOP }
            context.startService(i)
        }
    }
}
