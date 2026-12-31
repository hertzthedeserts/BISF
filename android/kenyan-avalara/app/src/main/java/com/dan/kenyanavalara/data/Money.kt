package com.dan.kenyanavalara.data

import java.util.Locale
import kotlin.math.abs

/**
 * A KES amount stored as whole cents. All financial math in the app uses this type –
 * never Float/Double – so totals are exact and auditable.
 */
@JvmInline
value class Money(val cents: Long) : Comparable<Money> {
    operator fun plus(other: Money) = Money(Math.addExact(cents, other.cents))
    operator fun minus(other: Money) = Money(Math.subtractExact(cents, other.cents))
    operator fun times(quantity: Long) = Money(Math.multiplyExact(cents, quantity))
    override fun compareTo(other: Money) = cents.compareTo(other.cents)

    /** e.g. "KES 12,500.00" */
    fun format(): String {
        val a = abs(cents)
        val body = String.format(Locale.US, "%,d.%02d", a / 100, a % 100)
        return (if (cents < 0) "-KES " else "KES ") + body
    }

    companion object {
        val ZERO = Money(0)

        fun ofShillings(shillings: Long) = Money(Math.multiplyExact(shillings, 100L))

        private val INPUT = Regex("""^\d{1,12}(\.\d{1,2})?$""")

        /** Parses user input like "1,250.5". Returns null when the text is not a valid amount. */
        fun parse(input: String): Money? {
            val text = input.trim().replace(",", "")
            if (!INPUT.matches(text)) return null
            val parts = text.split(".")
            val whole = parts[0].toLong()
            val fraction = if (parts.size > 1) parts[1].padEnd(2, '0').toLong() else 0L
            return Money(whole * 100 + fraction)
        }
    }
}

fun Iterable<Money>.sum(): Money = fold(Money.ZERO) { acc, m -> acc + m }
