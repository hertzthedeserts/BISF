package com.dan.kenyanavalara.data

enum class TaxCategory(val label: String) {
    STANDARD("Standard rated"),
    ZERO_RATED("Zero rated"),
    EXEMPT("Exempt"),
}

/**
 * VAT rates in basis points (1600 = 16.00%).
 *
 * Rates are configuration, not business logic: in production they should be loaded from
 * your backend's tax-rate service so a change by KRA doesn't need an app release.
 * [mockDefault] is only for demo mode – confirm current rates with KRA before going live.
 */
data class TaxConfig(private val rateBasisPoints: Map<TaxCategory, Int>) {
    fun rateFor(category: TaxCategory): Int =
        rateBasisPoints[category] ?: error("No VAT rate configured for $category")

    companion object {
        fun mockDefault() = TaxConfig(
            mapOf(
                TaxCategory.STANDARD to 1600,
                TaxCategory.ZERO_RATED to 0,
                TaxCategory.EXEMPT to 0,
            )
        )
    }
}

data class Totals(val net: Money, val vat: Money) {
    val gross: Money get() = net + vat
}

object VatCalculator {
    /** VAT on a net amount, rounded half-up to the nearest cent using integer math only. */
    fun vatFor(net: Money, basisPoints: Int): Money {
        require(net.cents >= 0) { "Net amount must not be negative" }
        require(basisPoints >= 0) { "Rate must not be negative" }
        val scaled = Math.multiplyExact(net.cents, basisPoints.toLong())
        return Money((scaled + 5_000) / 10_000)
    }

    /** VAT is calculated per line, then summed – the usual approach for itemised tax invoices. */
    fun totals(lines: List<InvoiceLine>, config: TaxConfig): Totals {
        var net = Money.ZERO
        var vat = Money.ZERO
        for (line in lines) {
            val lineNet = line.net
            net += lineNet
            vat += vatFor(lineNet, config.rateFor(line.category))
        }
        return Totals(net, vat)
    }
}

object KraPin {
    // A = individual, P = non-individual, followed by 9 digits and a check letter. e.g. P051234567X
    private val PATTERN = Regex("^[AP]\\d{9}[A-Z]$")

    fun normalize(input: String) = input.trim().uppercase()
    fun isValid(input: String) = PATTERN.matches(normalize(input))
}
