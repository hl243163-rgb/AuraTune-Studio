package com.auratune.hifi.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

object AuraColors {
    val Chassis = Color(0xFF090B10)
    val Panel = Color(0xFF10141D)
    val Card = Color(0xFF151B27)
    val Elevated = Color(0xFF1E2638)
    val Border = Color(0x22FFFFFF)
    val Gold = Color(0xFFF5B851)
    val GoldDim = Color(0x28F5B851)
    val Cyan = Color(0xFF38D9F5)
    val CyanDim = Color(0x2438D9F5)
    val Emerald = Color(0xFF2DD4BF)
    val Crimson = Color(0xFFFB4F66)
    val TextPrimary = Color(0xFFEEF2F8)
    val TextSecondary = Color(0xFF98A4B8)
    val TextMuted = Color(0xFF647188)
}

private val AuraColorScheme = darkColorScheme(
    primary = AuraColors.Gold,
    onPrimary = Color(0xFF10131A),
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
