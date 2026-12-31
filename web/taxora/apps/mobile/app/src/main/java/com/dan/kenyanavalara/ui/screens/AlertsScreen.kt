package com.dan.kenyanavalara.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Event
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Card
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.dan.kenyanavalara.ui.AppViewModel
import com.dan.kenyanavalara.ui.components.MockBanner
import com.dan.kenyanavalara.ui.components.ScreenScaffold
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit

private val DUE = DateTimeFormatter.ofPattern("EEE d MMM yyyy")

internal fun daysUntil(date: LocalDate, today: LocalDate = LocalDate.now()) = ChronoUnit.DAYS.between(today, date)

internal fun dueText(date: LocalDate): String {
    val d = daysUntil(date)
    return when {
        d < 0 -> "Overdue by ${-d} day" + if (d == -1L) "" else "s"
        d == 0L -> "Due today"
        d == 1L -> "Due tomorrow"
        else -> "Due in $d days"
    }
}

@Composable
internal fun urgencyColor(date: LocalDate): Color {
    val d = daysUntil(date)
    return when {
        d <= 3 -> MaterialTheme.colorScheme.error
        d <= 10 -> MaterialTheme.colorScheme.tertiary
        else -> MaterialTheme.colorScheme.onSurfaceVariant
    }
}

@Composable
fun AlertsScreen(vm: AppViewModel) {
    val alerts by vm.alerts.collectAsStateWithLifecycle()
    ScreenScaffold(title = "Compliance alerts") { padding ->
        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(16.dp, 8.dp, 16.dp, 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item { MockBanner("Sample deadlines based on the usual KRA calendar. Confirm dates with KRA and your county.") }
            items(alerts, key = { it.id }) { alert ->
                val color = urgencyColor(alert.dueDate)
                Card(Modifier.fillMaxWidth()) {
                    Row(Modifier.padding(16.dp), verticalAlignment = Alignment.Top) {
                        Icon(
                            if (daysUntil(alert.dueDate) <= 3) Icons.Filled.Warning else Icons.Filled.Event,
                            contentDescription = null,
                            tint = color,
                        )
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(alert.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                            Text("${alert.authority} · ${alert.dueDate.format(DUE)}", style = MaterialTheme.typography.bodySmall)
                            Text(dueText(alert.dueDate), color = color, style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(vertical = 4.dp))
                            Text(alert.description, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
        }
    }
}
