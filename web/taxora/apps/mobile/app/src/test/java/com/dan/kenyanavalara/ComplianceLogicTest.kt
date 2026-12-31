package com.dan.kenyanavalara

import com.dan.kenyanavalara.data.AppRepository
import com.dan.kenyanavalara.data.EtimsStatus
import com.dan.kenyanavalara.data.InvoiceLine
import com.dan.kenyanavalara.data.KraPin
import com.dan.kenyanavalara.data.MockEtimsClient
import com.dan.kenyanavalara.data.Money
import com.dan.kenyanavalara.data.Reconciler
import com.dan.kenyanavalara.data.SampleData
import com.dan.kenyanavalara.data.TaxCategory
import com.dan.kenyanavalara.data.TaxConfig
import com.dan.kenyanavalara.data.VatCalculator
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.Month

class ComplianceLogicTest {
    private val config = TaxConfig.mockDefault()

    @Test fun parsesMoneyWithoutFloatingPoint() {
        assertEquals(Money(125_050), Money.parse("1,250.5"))
        assertEquals(Money(10), Money.parse("0.10"))
        assertNull(Money.parse("12.345"))
        assertNull(Money.parse("-5"))
        assertNull(Money.parse("abc"))
    }

    @Test fun formatsKes() {
        assertEquals("KES 19,140.00", Money.ofShillings(19_140).format())
        assertEquals("-KES 0.05", Money(-5).format())
    }

    @Test fun vatRoundsHalfUpToTheCent() {
        assertEquals(Money(16), VatCalculator.vatFor(Money(100), 1600))
        assertEquals(Money.ofShillings(2_640), VatCalculator.vatFor(Money.ofShillings(16_500), 1600))
    }

    @Test fun vatRoundingEdgeCases() {
        assertEquals(Money(0), VatCalculator.vatFor(Money(3), 1600))     // 0.48 cent -> 0
        assertEquals(Money(1), VatCalculator.vatFor(Money(4), 1600))     // 0.64 cent -> 1
        assertEquals(Money(1), VatCalculator.vatFor(Money(5), 1000))     // exactly 0.5 cent -> 1 (half-up)
    }

    @Test fun totalsMixStandardZeroRatedAndExempt() {
        val lines = listOf(
            InvoiceLine("Oil", 4, Money.ofShillings(1_250), TaxCategory.STANDARD),
            InvoiceLine("Flour", 5, Money.ofShillings(1_800), TaxCategory.ZERO_RATED),
            InvoiceLine("Training", 1, Money.ofShillings(2_000), TaxCategory.EXEMPT),
        )
        val t = VatCalculator.totals(lines, config)
        assertEquals(Money.ofShillings(16_000), t.net)
        assertEquals(Money.ofShillings(800), t.vat)
        assertEquals(Money.ofShillings(16_800), t.gross)
    }

    @Test fun validatesKraPins() {
        assertTrue(KraPin.isValid("P051234567X"))
        assertTrue(KraPin.isValid(" a012345678b "))
        assertFalse(KraPin.isValid("P05123456X"))
        assertFalse(KraPin.isValid("B051234567X"))
    }

    @Test fun reconcilerNeedsExactReferenceAndAmount() {
        val invoices = SampleData.invoices(config)
        val txs = SampleData.transactions()
        assertEquals("INV-1001", Reconciler.suggestMatch(txs[0], invoices)?.number)
        assertEquals("INV-1002", Reconciler.suggestMatch(txs[1], invoices)?.number) // lower-case ref
        assertNull(Reconciler.suggestMatch(txs[2], invoices)) // partial payment
        assertNull(Reconciler.suggestMatch(txs[3], invoices)) // unknown ref
    }

    @Test fun autoMatchMarksInvoicesPaidAndUndoReverts() {
        val repo = AppRepository(MockEtimsClient(latencyMs = 0), config)
        assertEquals(2, repo.autoMatchAll())
        assertEquals(0, repo.autoMatchAll()) // idempotent
        assertTrue(repo.invoices.value.first { it.number == "INV-1001" }.paid)
        repo.unmatch(repo.transactions.value[0].receipt)
        assertFalse(repo.invoices.value.first { it.number == "INV-1001" }.paid)
    }

    @Test fun etimsSubmissionIsIdempotent() = runTest {
        val repo = AppRepository(MockEtimsClient(latencyMs = 0), config)
        val inv = repo.createDraft("Test Ltd", "P051234567X",
            listOf(InvoiceLine("Item", 1, Money.ofShillings(100), TaxCategory.STANDARD)))
        assertEquals("INV-1005", inv.number)
        repo.submitToEtims(inv.id)
        val first = repo.invoices.value.first { it.id == inv.id }
        assertEquals(EtimsStatus.SUBMITTED, first.status)
        assertTrue(first.etimsReference!!.startsWith("MOCK-"))
        repo.submitToEtims(inv.id)
        assertEquals(first, repo.invoices.value.first { it.id == inv.id })
    }

    @Test fun deadlinesRollForward() {
        assertEquals(LocalDate.of(2026, 11, 20), SampleData.nextMonthly(20, LocalDate.of(2026, 11, 10)))
        assertEquals(LocalDate.of(2026, 12, 9), SampleData.nextMonthly(9, LocalDate.of(2026, 11, 10)))
        assertEquals(LocalDate.of(2027, 3, 31), SampleData.nextAnnual(Month.MARCH, 31, LocalDate.of(2026, 11, 10)))
    }
}
