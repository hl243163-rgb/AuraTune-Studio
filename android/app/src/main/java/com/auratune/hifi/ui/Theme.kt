package com.auratune.hifi.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

object AuraColors {
    val Chassis = Color(0xFF0B0D10)
    val Panel = Color(0xFF111419)
    val Card = Color(0xFF161A21)
    val Elevated = Color(0xFF20252F)
    val Border = Color(0x1EFFFFFF)
    val Gold = Color(0xFF6CB6F8)      // Glacier Ice Blue (Zero-Yellow Titanium Ice theme)
    val GoldDim = Color(0x246CB6F8)
    val Cyan = Color(0xFF7DD3FC)
    val CyanDim = Color(0x227DD3FC)
    val Emerald = Color(0xFF34D399)
    val Crimson = Color(0xFFF4667A)
    val TextPrimary = Color(0xFFEEF2F7)
    val TextSecondary = Color(0xFF9AA6B8)
    val TextMuted = Color(0xFF687488)
}

private val AuraColorScheme = darkColorScheme(
    primary = AuraColors.Gold,
    onPrimary = Color(0xFF09111A),
    secondary = AuraColors.Cyan,
    onSecondary = Color(0xFF07131A),
    tertiary = AuraColors.Emerald,
    background = AuraColors.Chassis,
    onBackground = AuraColors.TextPrimary,
    surface = AuraColors.Panel,
    onSurface = AuraColors.TextPrimary,
    surfaceVariant = AuraColors.Card,
    onSurfaceVariant = AuraColors.TextSecondary,
    error = AuraColors.Crimson,
)

@Composable
fun AuraTuneTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = AuraColorScheme,
        content = content
    )
}
