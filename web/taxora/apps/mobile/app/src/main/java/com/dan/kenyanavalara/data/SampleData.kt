package com.dan.kenyanavalara.data

import java.time.LocalDate
import java.time.LocalDateTime
import java.time.Month
import java.time.YearMonth

/** Demo data so every screen has something to show before the backend exists. */
object SampleData {

    fun invoices(config: TaxConfig, today: LocalDate = LocalDate.now()): List<Invoice> {
        fun inv(n: Int, customer: String, pin: String?, daysAgo: Long, lines: List<InvoiceLine>, status: EtimsStatus) =
            Invoice(
                id = "inv-$n",
                number = "INV-$n",
                customerName = customer,
                customerPin = pin,
                issueDate = today.minusDays(daysAgo),
                lines = lines,
                totals = VatCalculator.totals(lines, config),
                status = status,
                etimsReference = if (status == EtimsStatus.SUBMITTED) "MOCK-INV-$n-A1B2C" else null,
            )
        return listOf(
            inv(1001, "Savannah Hardware Ltd", "P051234567X", 1, listOf(
                InvoiceLine("Cement 50kg", 20, Money.ofShillings(750), TaxCategory.STANDARD),
                InvoiceLine("Delivery", 1, Money.ofShillings(1_500), TaxCategory.STANDARD),
            ), EtimsStatus.SUBMITTED),
            inv(1002, "Mama Njeri Grocers", null, 0, listOf(
                InvoiceLine("Maize flour 2kg (bale)", 5, Money.ofShillings(1_800), TaxCategory.ZERO_RATED),
                InvoiceLine("Cooking oil 5L", 4, Money.ofShillings(1_250), TaxCategory.STANDARD),
            ), EtimsStatus.SUBMITTED),
            inv(1003, "Kisumu Agrovet", "P052345678Y", 3, listOf(
                InvoiceLine("IT support – monthly retainer", 1, Money.ofShillings(25_000), TaxCategory.STANDARD),
            ), EtimsStatus.DRAFT),
            inv(1004, "Mombasa Freight Co.", "P053456789Z", 6, listOf(
                InvoiceLine("Laptop repair", 2, Money.ofShillings(4_500), TaxCategory.STANDARD),
            ), EtimsStatus.FAILED).copy(etimsError = "Mock: connection timed out"),
        )
    }

    fun transactions(now: LocalDateTime = LocalDateTime.now()): List<MpesaTransaction> = listOf(
        // Exact match for INV-1001: (20*750 + 1500) * 1.16 = 19,140.00
        MpesaTransaction("SKD4H7J2LQ", "JOHN KAMAU", "0712***678", Money.ofShillings(19_140), "INV-1001", now.minusHours(5)),
        // INV-1002: 9,000 zero-rated + 5,000 * 1.16 = 14,800.00 – reference typed in lower case
        MpesaTransaction("SKC9P3M1XA", "NJERI WANJIKU", "0722***431", Money.ofShillings(14_800), "inv-1002", now.minusHours(26)),
        // Partial payment – needs manual review
        MpesaTransaction("SKB2T8R5VN", "OTIENO ODHIAMBO", "0733***902", Money.ofShillings(10_000), "INV-1003", now.minusDays(2)),
        // Unknown reference
        MpesaTransaction("SKA7W1E6ZD", "ALI HASSAN", "0701***215", Money.ofShillings(3_480), "REPAIR", now.minusDays(3)),
    )

    /**
     * Sample statutory deadlines, computed relative to today. These follow the commonly published
     * KRA calendar (PAYE by the 9th, VAT by the 20th, individual returns by 30 June) – confirm
     * dates with KRA and your county before relying on them.
     */
    fun alerts(today: LocalDate = LocalDate.now()): List<ComplianceAlert> {
        val paye = nextMonthly(9, today)
        val vat = nextMonthly(20, today)
        val periodForVat = YearMonth.from(vat).minusMonths(1)
        return listOf(
            ComplianceAlert("paye", "PAYE remittance", "KRA", paye,
                "File and pay PAYE for ${YearMonth.from(paye).minusMonths(1).month.pretty()} on iTax."),
            ComplianceAlert("vat", "VAT return & payment", "KRA", vat,
                "File the VAT3 return for ${periodForVat.month.pretty()} ${periodForVat.year}. Check that all sales are on eTIMS first."),
            ComplianceAlert("etims", "eTIMS invoices pending", "KRA", today.plusDays(1),
                "Draft or failed invoices should be transmitted to eTIMS before the VAT return."),
            ComplianceAlert("permit", "Single Business Permit renewal", "County Government", nextAnnual(Month.MARCH, 31, today),
                "Sample county deadline – renewal dates vary by county."),
            ComplianceAlert("itr", "Annual income tax return", "KRA", nextAnnual(Month.JUNE, 30, today),
                "File the annual income tax return on iTax."),
        ).sortedBy { it.dueDate }
    }

    internal fun nextMonthly(day: Int, today: LocalDate): LocalDate =
        if (today.dayOfMonth <= day) today.withDayOfMonth(day) else today.plusMonths(1).withDayOfMonth(day)

    internal fun nextAnnual(month: Month, day: Int, today: LocalDate): LocalDate {
        val thisYear = LocalDate.of(today.year, month, day)
        return if (!today.isAfter(thisYear)) thisYear else thisYear.plusYears(1)
    }

    private fun Month.pretty() = name.lowercase().replaceFirstChar { it.uppercase() }
}
