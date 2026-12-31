# Kenyan Avalara – Android app (v0.1, demo mode)

Kotlin + Jetpack Compose (Material 3). Same toolchain as your KCAALERT project:
AGP 9.1.0, Gradle 9.3.1, Kotlin 2.2.10, compileSdk 36.1, minSdk 26.

## Screens
- **Login** – demo auth (any valid email + 6-character password)
- **Dashboard** – output VAT this month, invoices not on eTIMS, unmatched M-Pesa payments, next deadline
- **Invoices** – list, create (line items, Standard/Zero-rated/Exempt), submit to eTIMS (mock)
- **M-Pesa** – auto-match payments by account ref + exact amount, manual match, undo
- **Alerts** – PAYE, VAT, eTIMS, county permit and income tax deadlines

## Design rules followed
- Money is `Long` cents (`data/Money.kt`), never Float/Double
- VAT rates come from `TaxConfig` (load from backend in production), not hard-coded in logic
- eTIMS is behind the `EtimsClient` interface; `MockEtimsClient` makes no network calls and
  references start with `MOCK-`. Real eTIMS calls must go through your backend, never from the phone
- Submissions and matching are idempotent

## Run
Open the `KenyanAvalara` folder in Android Studio, let Gradle sync, then Run ▶ on an emulator or phone.
Unit tests: `app/src/test/.../ComplianceLogicTest.kt` (right-click → Run).

## Next steps
1. Backend (NestJS) with real auth and an eTIMS (OSCU/VSCU) integration
2. Room database for offline invoices
3. M-Pesa Daraja C2B callbacks feeding the reconciliation screen
4. Push notifications for deadlines
