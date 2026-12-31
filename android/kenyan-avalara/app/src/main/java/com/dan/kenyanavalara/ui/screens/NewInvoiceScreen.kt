@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package com.dan.kenyanavalara.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.dan.kenyanavalara.data.InvoiceLine
import com.dan.kenyanavalara.data.KraPin
import com.dan.kenyanavalara.data.Money
import com.dan.kenyanavalara.data.TaxCategory
import com.dan.kenyanavalara.data.VatCalculator
import com.dan.kenyanavalara.ui.AppViewModel
import com.dan.kenyanavalara.ui.components.ScreenScaffold

@Composable
fun NewInvoiceScreen(vm: AppViewModel, onDone: () -> Unit) {
    var customer by rememberSaveable { mutableStateOf("") }
    var pin by rememberSaveable { mutableStateOf("") }
    val lines = remember { mutableStateListOf<InvoiceLine>() }

    var description by rememberSaveable { mutableStateOf("") }
    var quantity by rememberSaveable { mutableStateOf("1") }
    var price by rememberSaveable { mutableStateOf("") }
    var category by rememberSaveable { mutableStateOf(TaxCategory.STANDARD) }
    var lineError by remember { mutableStateOf<String?>(null) }
    var formError by remember { mutableStateOf<String?>(null) }

    val totals = VatCalculator.totals(lines, vm.repository.taxConfig)
    val pinInvalid = pin.isNotBlank() && !KraPin.isValid(pin)

    fun addLine() {
        val qty = quantity.trim().toLongOrNull()
        val unit = Money.parse(price)
        lineError = when {
            description.isBlank() -> "Enter an item description"
            qty == null || qty <= 0 -> "Quantity must be a whole number above 0"
            unit == null -> "Enter a valid unit price, e.g. 1500 or 1,500.50"
            else -> null
        }
        if (lineError == null) {
            lines += InvoiceLine(description.trim(), qty!!, unit!!, category)
            description = ""; quantity = "1"; price = ""
        }
    }

    fun save(submit: Boolean) {
        formError = when {
            customer.isBlank() -> "Enter the customer name"
            pinInvalid -> "Customer KRA PIN looks wrong (format: P051234567X)"
            lines.isEmpty() -> "Add at least one line item"
            else -> null
        }
        if (formError == null) {
            vm.createInvoice(customer, pin.ifBlank { null }, lines.toList(), submit)
            onDone()
        }
    }

    ScreenScaffold(
        title = "New invoice",
        navigationIcon = {
            IconButton(onClick = onDone) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") }
        },
    ) { padding ->
        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(padding).imePadding(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item { Column {
                Text("Customer", style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(
                    value = customer, onValueChange = { customer = it; formError = null },
                    label = { Text("Customer name") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
                )
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(
                    value = pin, onValueChange = { pin = it.uppercase(); formError = null },
                    label = { Text("Customer KRA PIN (optional)") }, singleLine = true,
                    isError = pinInvalid,
                    supportingText = { Text(if (pinInvalid) "Format: letter, 9 digits, letter (e.g. P051234567X)" else "Required for B2B input-VAT claims") },
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters),
                    modifier = Modifier.fillMaxWidth(),
                )
            } }

            item {
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Add item", style = MaterialTheme.typography.titleMedium)
                        OutlinedTextField(
                            value = description, onValueChange = { description = it; lineError = null },
                            label = { Text("Description") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(
                                value = quantity, onValueChange = { quantity = it; lineError = null },
                                label = { Text("Qty") }, singleLine = true, modifier = Modifier.weight(1f),
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                            )
                            OutlinedTextField(
                                value = price, onValueChange = { price = it; lineError = null },
                                label = { Text("Unit price (KES, excl. VAT)") }, singleLine = true, modifier = Modifier.weight(2f),
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                            )
                        }
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            TaxCategory.entries.forEach { c ->
                                FilterChip(selected = category == c, onClick = { category = c }, label = { Text(c.label) })
                            }
                        }
                        lineError?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
                        OutlinedButton(onClick = { addLine() }) {
                            Icon(Icons.Filled.Add, contentDescription = null)
                            Text(" Add line")
                        }
                    }
                }
            }

            itemsIndexed(lines) { index, line ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(line.description, style = MaterialTheme.typography.bodyLarge)
                        Text(
                            "${line.quantity} × ${line.unitPrice.format()} · ${line.category.label}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Text(line.net.format(), style = MaterialTheme.typography.bodyMedium)
                    IconButton(onClick = { lines.removeAt(index) }) {
                        Icon(Icons.Filled.Delete, contentDescription = "Remove ${line.description}")
                    }
                }
            }

            item { Column {
                HorizontalDivider()
                Spacer(Modifier.height(8.dp))
                TotalRow("Net", totals.net.format())
                TotalRow("VAT", totals.vat.format())
                TotalRow("Total", totals.gross.format(), bold = true)
                formError?.let {
                    Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 8.dp))
                }
                Spacer(Modifier.height(16.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    OutlinedButton(onClick = { save(submit = false) }, modifier = Modifier.weight(1f)) { Text("Save draft") }
                    Button(onClick = { save(submit = true) }, modifier = Modifier.weight(1f)) { Text("Submit to eTIMS") }
                }
            } }
        }
    }
}

@Composable
private fun TotalRow(label: String, value: String, bold: Boolean = false) {
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
        Text(label, modifier = Modifier.weight(1f), fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal)
        Text(value, fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal)
    }
}
