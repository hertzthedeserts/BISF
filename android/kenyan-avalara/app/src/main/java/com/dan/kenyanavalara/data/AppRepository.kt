package com.dan.kenyanavalara.data

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import java.time.LocalDate
import java.util.UUID

/**
 * In-memory store for demo mode. Swap the internals for API calls (and Room for offline cache)
 * without changing the screens – they only see these StateFlows and functions.
 */
class AppRepository(
    private val etims: EtimsClient,
    val taxConfig: TaxConfig,
) {
    private val _invoices = MutableStateFlow(SampleData.invoices(taxConfig))
    val invoices: StateFlow<List<Invoice>> = _invoices.asStateFlow()

    private val _transactions = MutableStateFlow(SampleData.transactions())
    val transactions: StateFlow<List<MpesaTransaction>> = _transactions.asStateFlow()

    private val _alerts = MutableStateFlow(SampleData.alerts())
    val alerts: StateFlow<List<ComplianceAlert>> = _alerts.asStateFlow()

    private fun nextNumber(): String {
        val max = _invoices.value.mapNotNull { it.number.removePrefix("INV-").toIntOrNull() }.maxOrNull() ?: 1000
        return "INV-${max + 1}"
    }

    fun createDraft(customerName: String, customerPin: String?, lines: List<InvoiceLine>): Invoice {
        require(customerName.isNotBlank()) { "Customer name is required" }
        require(lines.isNotEmpty()) { "Add at least one line item" }
        val invoice = Invoice(
            id = UUID.randomUUID().toString(),
            number = nextNumber(),
            customerName = customerName.trim(),
            customerPin = customerPin?.let(KraPin::normalize)?.takeIf { it.isNotEmpty() },
            issueDate = LocalDate.now(),
            lines = lines,
            totals = VatCalculator.totals(lines, taxConfig),
        )
        _invoices.update { listOf(invoice) + it }
        return invoice
    }

    /** Idempotent: an invoice already submitted (or in flight) is never sent twice. */
    suspend fun submitToEtims(invoiceId: String) {
        val invoice = _invoices.value.firstOrNull { it.id == invoiceId } ?: return
        if (invoice.status == EtimsStatus.SUBMITTED || invoice.status == EtimsStatus.SUBMITTING) return
        updateInvoice(invoiceId) { it.copy(status = EtimsStatus.SUBMITTING, etimsError = null) }
        val result = try {
            etims.submit(invoice)
        } catch (e: Exception) {
            EtimsResult.Rejected(e.message ?: "Unknown error")
        }
        updateInvoice(invoiceId) {
            when (result) {
                is EtimsResult.Accepted -> it.copy(status = EtimsStatus.SUBMITTED, etimsReference = result.reference)
                is EtimsResult.Rejected -> it.copy(status = EtimsStatus.FAILED, etimsError = result.reason)
            }
        }
    }

    fun match(receipt: String, invoiceId: String) {
        _transactions.update { list -> list.map { if (it.receipt == receipt) it.copy(matchedInvoiceId = invoiceId) else it } }
        updateInvoice(invoiceId) { it.copy(paid = true) }
    }

    fun unmatch(receipt: String) {
        val invoiceId = _transactions.value.firstOrNull { it.receipt == receipt }?.matchedInvoiceId ?: return
        _transactions.update { list -> list.map { if (it.receipt == receipt) it.copy(matchedInvoiceId = null) else it } }
        val stillPaid = _transactions.value.any { it.matchedInvoiceId == invoiceId }
        if (!stillPaid) updateInvoice(invoiceId) { it.copy(paid = false) }
    }

    /** Applies every exact suggestion. Returns how many payments were matched. */
    fun autoMatchAll(): Int {
        var count = 0
        for (tx in _transactions.value) {
            val suggestion = Reconciler.suggestMatch(tx, _invoices.value) ?: continue
            match(tx.receipt, suggestion.id)
            count++
        }
        return count
    }

    private fun updateInvoice(id: String, transform: (Invoice) -> Invoice) {
        _invoices.update { list -> list.map { if (it.id == id) transform(it) else it } }
    }
}
