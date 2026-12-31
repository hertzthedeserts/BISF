package com.dan.kenyanavalara.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val LightColors = lightColorScheme(
    primary = Color(0xFF006B3F),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFA6F3C6),
    onPrimaryContainer = Color(0xFF002111),
    secondary = Color(0xFF4E6355),
    secondaryContainer = Color(0xFFD0E8D6),
    onSecondaryContainer = Color(0xFF0B1F14),
    tertiary = Color(0xFF3B6470),
    tertiaryContainer = Color(0xFFBFE9F7),
    onTertiaryContainer = Color(0xFF001F27),
    error = Color(0xFFBA1A1A),
    background = Color(0xFFF6FBF4),
    surface = Color(0xFFF6FBF4),
)

private val DarkColors = darkColorScheme(
    primary = Color(0xFF8AD6AB),
    onPrimary = Color(0xFF003920),
    primaryContainer = Color(0xFF005230),
    onPrimaryContainer = Color(0xFFA6F3C6),
    secondary = Color(0xFFB4CCBA),
    secondaryContainer = Color(0xFF364B3E),
    onSecondaryContainer = Color(0xFFD0E8D6),
    tertiary = Color(0xFFA3CDDB),
    tertiaryContainer = Color(0xFF214C57),
    onTertiaryContainer = Color(0xFFBFE9F7),
    error = Color(0xFFFFB4AB),
    background = Color(0xFF0F1511),
    surface = Color(0xFF0F1511),
)

@Composable
fun KenyanAvalaraTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    MaterialTheme(
        colorScheme = if (darkTheme) DarkColors else LightColors,
        content = content,
    )
}
