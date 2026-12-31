package com.dan.kenyanavalara.data

object Reconciler {
    /**
     * Suggests the invoice a payment belongs to: the M-Pesa account reference must equal the
     * invoice number (case-insensitive) AND the amount must equal the invoice total exactly.
     * Anything looser is left for a person to match manually.
     */
    fun suggestMatch(tx: MpesaTransaction, invoices: List<Invoice>): Invoice? {
        if (tx.matchedInvoiceId != null) return null
        val ref = tx.accountRef.trim()
        return invoices.firstOrNull { inv ->
            !inv.paid && inv.number.equals(ref, ignoreCase = true) && inv.gross == tx.amount
        }
    }
}
