package com.dan.kenyanavalara.data

import kotlinx.coroutines.delay

sealed interface EtimsResult {
    data class Accepted(val reference: String) : EtimsResult
    data class Rejected(val reason: String) : EtimsResult
}

/**
 * Submits a tax invoice to KRA eTIMS.
 *
 * Production design: the app calls YOUR backend, and the backend talks to eTIMS (OSCU/VSCU)
 * with the business's credentials. Never ship KRA credentials or call KRA directly from the phone.
 */
interface EtimsClient {
    suspend fun submit(invoice: Invoice): EtimsResult
}

/** MOCK ONLY – no network call is made and references are clearly prefixed "MOCK-". */
class MockEtimsClient(private val latencyMs: Long = 1_200) : EtimsClient {
    override suspend fun submit(invoice: Invoice): EtimsResult {
        delay(latencyMs)
        if (invoice.lines.isEmpty()) return EtimsResult.Rejected("Invoice has no line items")
        val pin = invoice.customerPin
        if (pin != null && !KraPin.isValid(pin)) {
            return EtimsResult.Rejected("Customer KRA PIN is not valid")
        }
        val suffix = (invoice.id.hashCode().toLong() and 0xFFFFF).toString(16).uppercase()
        return EtimsResult.Accepted("MOCK-${invoice.number}-$suffix")
    }
}
