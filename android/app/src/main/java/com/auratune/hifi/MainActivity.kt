package com.auratune.hifi

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import com.auratune.hifi.dsp.AuraAudioEngine
import com.auratune.hifi.dsp.AuraTuneService
import com.auratune.hifi.dsp.ToneGenerator
import com.auratune.hifi.ui.AuraTuneScreen
import com.auratune.hifi.ui.AuraTuneTheme

class MainActivity : ComponentActivity() {

    private val toneGen = ToneGenerator()

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {
        AuraTuneService.start(this)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            AuraTuneService.start(this)
        }
        AuraAudioEngine.startGlobal()

        setContent {
            AuraTuneTheme {
                AuraTuneScreen(toneGen = toneGen)
            }
        }
    }

    override fun onDestroy() {
        toneGen.stop()
        super.onDestroy()
    }
}
