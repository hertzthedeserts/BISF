package com.dan.kenyanavalara.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CloudUpload
import androidx.compose.material3.Card
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.dan.kenyanavalara.data.EtimsStatus
import com.dan.kenyanavalara.data.Invoice
import com.dan.kenyanavalara.ui.AppViewModel
import com.dan.kenyanavalara.ui.components.EtimsStatusPill
import com.dan.kenyanavalara.ui.components.MockBanner
import com.dan.kenyanavalara.ui.components.Pill
import com.dan.kenyanavalara.ui.components.ScreenScaffold
import java.time.format.DateTimeFormatter

private val DATE = DateTimeFormatter.ofPattern("d MMM yyyy")

@Composable
fun InvoicesScreen(vm: AppViewModel, onNewInvoice: () -> Unit) {
    val invoices by vm.invoices.collectAsStateWithLifecycle()
    ScreenScaffold(
        title = "Invoices",
        floatingActionButton = {
            FloatingActionButton(onClick = onNewInvoice) {
                Icon(Icons.Filled.Add, contentDescription = "New invoice")
            }
        },
    ) { padding ->
        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(16.dp, 8.dp, 16.dp, 96.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item { MockBanner("eTIMS is in mock mode. Submissions are simulated and get a MOCK- reference.") }
            items(invoices, key = { it.id }) { invoice ->
                InvoiceCard(invoice, onSubmit = { vm.submitToEtims(invoice.id) })
            }
        }
    }
}

@Composable
fun InvoiceCard(invoice: Invoice, onSubmit: () -> Unit) {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(invoice.number, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    Text(invoice.customerName, style = MaterialTheme.typography.bodyMedium)
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text(invoice.gross.format(), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    Text(
                        "VAT ${invoice.totals.vat.format()}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            Spacer(Modifier.height(8.dp))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                EtimsStatusPill(invoice.status)
                if (invoice.paid) Pill("Paid", MaterialTheme.colorScheme.primary)
                Text(
                    invoice.issueDate.format(DATE) + (invoice.customerPin?.let { " · PIN $it" } ?: ""),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            invoice.etimsReference?.let {
                Text("eTIMS ref: $it", style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 6.dp))
            }
            invoice.etimsError?.let {
                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(top = 6.dp))
            }
            when (invoice.status) {
                EtimsStatus.DRAFT, EtimsStatus.FAILED -> OutlinedButton(onClick = onSubmit, modifier = Modifier.padding(top = 8.dp)) {
                    Icon(Icons.Filled.CloudUpload, contentDescription = null, modifier = Modifier.size(18.dp))
                    Text(
                        if (invoice.status == EtimsStatus.FAILED) "  Retry eTIMS" else "  Submit to eTIMS",
                    )
                }
                EtimsStatus.SUBMITTING -> CircularProgressIndicator(modifier = Modifier.padding(top = 8.dp).size(24.dp), strokeWidth = 2.dp)
                EtimsStatus.SUBMITTED -> Unit
            }
        }
    }
}
