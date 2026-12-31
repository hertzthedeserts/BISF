package com.dan.kenyanavalara.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dan.kenyanavalara.data.AppRepository
import com.dan.kenyanavalara.data.InvoiceLine
import com.dan.kenyanavalara.data.MockEtimsClient
import com.dan.kenyanavalara.data.TaxConfig
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

class AppViewModel(
    val repository: AppRepository = AppRepository(MockEtimsClient(), TaxConfig.mockDefault()),
) : ViewModel() {

    val invoices = repository.invoices
    val transactions = repository.transactions
    val alerts = repository.alerts

    private val _userEmail = MutableStateFlow<String?>(null)
    val userEmail: StateFlow<String?> = _userEmail.asStateFlow()

    /**
     * DEMO login: accepts any well-formed email and a 6+ character password.
     * Replace with your backend's auth (e.g. OAuth/OIDC) – never validate real credentials on-device.
     * Returns an error message, or null on success.
     */
    fun login(email: String, password: String): String? {
        if (!EMAIL.matches(email.trim())) return "Enter a valid email address"
        if (password.length < 6) return "Password must be at least 6 characters"
        _userEmail.value = email.trim()
        return null
    }

    fun logout() {
        _userEmail.value = null
    }

    /** Creates a draft and optionally sends it straight to (mock) eTIMS. */
    fun createInvoice(customerName: String, customerPin: String?, lines: List<InvoiceLine>, submit: Boolean) {
        val invoice = repository.createDraft(customerName, customerPin, lines)
        if (submit) submitToEtims(invoice.id)
    }

    fun submitToEtims(invoiceId: String) {
        viewModelScope.launch { repository.submitToEtims(invoiceId) }
    }

    fun match(receipt: String, invoiceId: String) = repository.match(receipt, invoiceId)
    fun unmatch(receipt: String) = repository.unmatch(receipt)
    fun autoMatchAll(): Int = repository.autoMatchAll()

    private companion object {
        val EMAIL = Regex("^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}$")
    }
}
