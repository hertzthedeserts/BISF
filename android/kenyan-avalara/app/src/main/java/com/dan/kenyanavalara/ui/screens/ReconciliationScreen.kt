package com.dan.kenyanavalara.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AutoFixHigh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.dan.kenyanavalara.data.Invoice
import com.dan.kenyanavalara.data.MpesaTransaction
import com.dan.kenyanavalara.data.Reconciler
import com.dan.kenyanavalara.ui.AppViewModel
import com.dan.kenyanavalara.ui.components.MockBanner
import com.dan.kenyanavalara.ui.components.Pill
import com.dan.kenyanavalara.ui.components.ScreenScaffold
import kotlinx.coroutines.launch
import java.time.format.DateTimeFormatter

private val TIME = DateTimeFormatter.ofPattern("d MMM, HH:mm")

@Composable
fun ReconciliationScreen(vm: AppViewModel) {
    val transactions by vm.transactions.collectAsStateWithLifecycle()
    val invoices by vm.invoices.collectAsStateWithLifecycle()
    var manualFor by remember { mutableStateOf<MpesaTransaction?>(null) }
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val suggestions = transactions.count { Reconciler.suggestMatch(it, invoices) != null }

    SnackbarOverlay(snackbar) {
        ScreenScaffold(title = "M-Pesa reconciliation") { padding ->
            LazyColumn(
                modifier = Modifier.fillMaxSize().padding(padding),
                contentPadding = PaddingValues(16.dp, 8.dp, 16.dp, 24.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                item { MockBanner("Sample M-Pesa payments. Connect your Paybill/Till via your backend (Daraja C2B) to load real ones.") }
                item {
                    Button(
                        onClick = {
                            val n = vm.autoMatchAll()
                            scope.launch { snackbar.showSnackbar(if (n == 0) "No exact matches found" else "Matched $n payment(s)") }
                        },
                        enabled = suggestions > 0,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Icon(Icons.Filled.AutoFixHigh, contentDescription = null)
                        Text("  Auto-match exact payments ($suggestions)")
                    }
                }
                items(transactions, key = { it.receipt }) { tx ->
                    TransactionCard(
                        tx = tx,
                        matched = invoices.firstOrNull { it.id == tx.matchedInvoiceId },
                        suggestion = Reconciler.suggestMatch(tx, invoices),
                        onMatch = { vm.match(tx.receipt, it.id) },
                        onUnmatch = { vm.unmatch(tx.receipt) },
                        onManual = { manualFor = tx },
                    )
                }
            }
        }
    }

    manualFor?.let { tx ->
        val open = invoices.filter { !it.paid }
        AlertDialog(
            onDismissRequest = { manualFor = null },
            title = { Text("Match ${tx.receipt}") },
            text = {
                Column {
                    Text("${tx.amount.format()} from ${tx.payerName}, ref \"${tx.accountRef}\"", style = MaterialTheme.typography.bodyMedium)
                    Spacer(Modifier.height(12.dp))
                    if (open.isEmpty()) Text("No unpaid invoices.")
                    open.forEach { inv ->
                        val diff = tx.amount - inv.gross
                        Column(
                            Modifier
                                .fillMaxWidth()
                                .clickable { vm.match(tx.receipt, inv.id); manualFor = null }
                                .padding(vertical = 10.dp)
                        ) {
                            Text("${inv.number} · ${inv.customerName}", fontWeight = FontWeight.SemiBold)
                            Text(
                                "Total ${inv.gross.format()}" + if (diff.cents != 0L) "  (difference ${diff.format()})" else "  (exact)",
                                style = MaterialTheme.typography.bodySmall,
                                color = if (diff.cents == 0L) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            },
            confirmButton = {},
            dismissButton = { TextButton(onClick = { manualFor = null }) { Text("Cancel") } },
        )
    }
}

/** Overlays a snackbar host above the screen content. */
@Composable
private fun SnackbarOverlay(snackbar: SnackbarHostState, content: @Composable () -> Unit) {
    Box(Modifier.fillMaxSize()) {
        content()
        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).padding(16.dp))
    }
}

@Composable
private fun TransactionCard(
    tx: MpesaTransaction,
    matched: Invoice?,
    suggestion: Invoice?,
    onMatch: (Invoice) -> Unit,
    onUnmatch: () -> Unit,
    onManual: () -> Unit,
) {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(tx.payerName, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    Text(
                        "${tx.receipt} · ${tx.phoneMasked} · ${tx.receivedAt.format(TIME)}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Text(tx.amount.format(), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            }
            Text("Account ref: ${tx.accountRef}", style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 4.dp))
            Spacer(Modifier.height(10.dp))
            when {
                matched != null -> Row(verticalAlignment = Alignment.CenterVertically) {
                    Pill("Matched to ${matched.number}", MaterialTheme.colorScheme.primary)
                    Spacer(Modifier.weight(1f))
                    TextButton(onClick = onUnmatch) { Text("Undo") }
                }
                suggestion != null -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = { onMatch(suggestion) }) { Text("Match ${suggestion.number}") }
                    OutlinedButton(onClick = onManual) { Text("Other…") }
                }
                else -> Row(verticalAlignment = Alignment.CenterVertically) {
                    Pill("Needs review", MaterialTheme.colorScheme.error)
                    Spacer(Modifier.weight(1f))
                    OutlinedButton(onClick = onManual) { Text("Match manually") }
                }
            }
        }
    }
}
