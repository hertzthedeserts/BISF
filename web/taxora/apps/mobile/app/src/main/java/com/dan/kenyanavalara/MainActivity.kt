package com.dan.kenyanavalara

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.dan.kenyanavalara.ui.KenyanAvalaraApp
import com.dan.kenyanavalara.ui.theme.KenyanAvalaraTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            KenyanAvalaraTheme {
                KenyanAvalaraApp()
            }
        }
    }
}
