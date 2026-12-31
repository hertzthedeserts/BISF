package com.dan.kenyanavalara.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.dan.kenyanavalara.data.EtimsStatus
import com.dan.kenyanavalara.data.sum
import com.dan.kenyanavalara.ui.AppViewModel
import com.dan.kenyanavalara.ui.Routes
import com.dan.kenyanavalara.ui.components.ScreenScaffold
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter

@Composable
fun DashboardScreen(vm: AppViewModel, onNavigate: (String) -> Unit, onNewInvoice: () -> Unit) {
    val invoices by vm.invoices.collectAsStateWithLifecycle()
    val transactions by vm.transactions.collectAsStateWithLifecycle()
    val alerts by vm.alerts.collectAsStateWithLifecycle()
    val email by vm.userEmail.collectAsStateWithLifecycle()

    val thisMonth = YearMonth.now()
    val monthInvoices = invoices.filter { YearMonth.from(it.issueDate) == thisMonth }
    val outputVat = monthInvoices.filter { it.status == EtimsStatus.SUBMITTED }.map { it.totals.vat }.sum()
    val sales = monthInvoices.map { it.gross }.sum()
    val pendingEtims = invoices.count { it.status == EtimsStatus.DRAFT || it.status == EtimsStatus.FAILED }
    val unmatched = transactions.count { it.matchedInvoiceId == null }
    val nextAlert = alerts.firstOrNull { !it.dueDate.isBefore(LocalDate.now()) }
    val monthLabel = thisMonth.format(DateTimeFormatter.ofPattern("MMMM yyyy"))

    ScreenScaffold(
        title = "Dashboard",
        actions = {
            IconButton(onClick = vm::logout) {
                Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = "Sign out")
            }
        },
        floatingActionButton = {
            ExtendedFloatingActionButton(
                onClick = onNewInvoice,
                icon = { Icon(Icons.Filled.Add, contentDescription = null) },
                text = { Text("New invoice") },
            )
        },
    ) { padding ->
        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(16.dp, 8.dp, 16.dp, 96.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item {
                Text(
                    "Signed in as ${email.orEmpty()}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            item {
                Card(
                    colors = CardDefaults.cardColors(
                        containerColor = MaterialTheme.colorScheme.primaryContainer,
                        contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
                    ),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(Modifier.padding(20.dp)) {
                        Text("Output VAT on eTIMS · $monthLabel", style = MaterialTheme.typography.labelLarge)
                        Spacer(Modifier.height(4.dp))
                        Text(outputVat.format(), style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
                        Spacer(Modifier.height(4.dp))
                        Text("Sales invoiced this month: ${sales.format()}", style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
                    StatCard(
                        label = "Not on eTIMS",
                        value = pendingEtims.toString(),
                        hint = "draft or failed",
                        warn = pendingEtims > 0,
                        modifier = Modifier.weight(1f),
                        onClick = { onNavigate(Routes.INVOICES) },
                    )
                    StatCard(
                        label = "Unmatched M-Pesa",
                        value = unmatched.toString(),
                        hint = "payments",
                        warn = unmatched > 0,
                        modifier = Modifier.weight(1f),
                        onClick = { onNavigate(Routes.RECONCILE) },
                    )
                }
            }
            if (nextAlert != null) {
                item {
                    Card(modifier = Modifier.fillMaxWidth().clickable { onNavigate(Routes.ALERTS) }) {
                        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text("Next deadline", style = MaterialTheme.typography.labelLarge)
                                Text(nextAlert.title, style = MaterialTheme.typography.titleMedium)
                                Text(
                                    "${nextAlert.authority} · ${dueText(nextAlert.dueDate)}",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = urgencyColor(nextAlert.dueDate),
                                )
                            }
                            Icon(Icons.Filled.ChevronRight, contentDescription = null)
                        }
                    }
                }
            }
            item {
                Text("Recent invoices", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp))
            }
            items(invoices.take(3).size) { i ->
                InvoiceCard(invoices[i], onSubmit = { vm.submitToEtims(invoices[i].id) })
            }
        }
    }
}

@Composable
private fun StatCard(label: String, value: String, hint: String, warn: Boolean, modifier: Modifier, onClick: () -> Unit) {
    Card(modifier = modifier.clickable(onClick = onClick)) {
        Column(Modifier.padding(16.dp)) {
            Text(label, style = MaterialTheme.typography.labelLarge)
            Spacer(Modifier.height(4.dp))
            Row(verticalAlignment = Alignment.Bottom) {
                Text(
                    value,
                    style = MaterialTheme.typography.headlineSmall,
                    fontWeight = FontWeight.Bold,
                    color = if (warn) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
                )
                Spacer(Modifier.width(6.dp))
                Text(hint, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}
