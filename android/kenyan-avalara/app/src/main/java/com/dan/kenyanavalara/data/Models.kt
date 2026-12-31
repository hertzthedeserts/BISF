package com.dan.kenyanavalara.data

import java.time.LocalDate
import java.time.LocalDateTime

data class InvoiceLine(
    val description: String,
    val quantity: Long,
    val unitPrice: Money,
    val category: TaxCategory,
) {
    val net: Money get() = unitPrice * quantity
}

enum class EtimsStatus { DRAFT, SUBMITTING, SUBMITTED, FAILED }

data class Invoice(
    val id: String,
    val number: String,
    val customerName: String,
    val customerPin: String?,
    val issueDate: LocalDate,
    val lines: List<InvoiceLine>,
    val totals: Totals,
    val status: EtimsStatus = EtimsStatus.DRAFT,
    val etimsReference: String? = null,
    val etimsError: String? = null,
    val paid: Boolean = false,
) {
    val gross: Money get() = totals.gross
}

data class MpesaTransaction(
    val receipt: String,
    val payerName: String,
    val phoneMasked: String,
    val amount: Money,
    val accountRef: String,
    val receivedAt: LocalDateTime,
    val matchedInvoiceId: String? = null,
)

data class ComplianceAlert(
    val id: String,
    val title: String,
    val authority: String,
    val dueDate: LocalDate,
    val description: String,
)
