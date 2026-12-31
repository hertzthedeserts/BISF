# Project Plan

KCA ALERT - An emergency alert and notification application for a specific community or organization (KCA). The app should allow users to send and receive alerts, possibly with location sharing, contact information, and emergency procedures.

## Project Brief

# Project Brief: KCA ALERT

## Features

*   **SOS Emergency Trigger**: A prominent, one-touch button to broadcast instant emergency alerts to community responders, automatically including the user's current GPS location.
*   **Real-time Push Notifications**: Instant reception of critical security, safety, and administrative alerts from the KCA organization to keep all members informed.

*   **Emergency Contact Directory**: A curated, one-tap dialing list for essential services, including community security, local police, fire departments, and medical services.
*   **Safety Procedures Library**: An offline-accessible repository of standard operating procedures for various emergencies such as fires, medical crises, or security lockdowns.

## High-Level Technical Stack
*   **Language**: Kotlin
*   **UI Framework**: Jetpack Compose with Material Design 3 (M3)
*   **Concurrency**: Kotlin Coroutines & Flow
*   **Networking**: Retrofit & OkHttp (for alert broadcasting and data synchronization)
*   **Location Services**: Google Play Services Location (for high-accuracy GPS sharing)
*   **Code Generation**: KSP (Kotlin Symbol Processing) for optimized build performance

## Implementation Steps

### Task_1_Theme_and_SOS: Setup Material 3 theme with a vibrant color scheme, implement Edge-to-Edge, and create the SOS Emergency Trigger screen with GPS location integration using Google Play Services.
- **Status:** IN_PROGRESS
- **Acceptance Criteria:**
  - Vibrant M3 theme and Edge-to-Edge implemented
  - SOS button UI exists and triggers location request
  - Current GPS coordinates are successfully retrieved and displayed/stored
- **StartTime:** 2026-03-14 22:04:13 EAT

### Task_2_Resources_and_Data: Develop the Emergency Contact Directory with one-tap dialing and the Safety Procedures Library for offline access using local data structures or Room.
- **Status:** PENDING
- **Acceptance Criteria:**
  - Contact directory displays a list with functional one-tap dialing
  - SOP library is readable and accessible offline
  - Bottom navigation or similar allows switching between SOS and Resources

### Task_3_Network_and_Notifications: Integrate Retrofit for broadcasting SOS alerts to a backend and setup the basic infrastructure for receiving real-time push notifications.
- **Status:** PENDING
- **Acceptance Criteria:**
  - Retrofit service handles alert broadcasting with API_KEY integration
  - Mock or real backend endpoint is called on SOS trigger
  - Push notification handling logic is implemented

### Task_4_Finalization_and_Verification: Create a function-matched adaptive icon, finalize UI aesthetics, and perform a final run to verify stability and requirement alignment.
- **Status:** PENDING
- **Acceptance Criteria:**
  - Adaptive app icon created and applied
  - App builds and runs without crashes
  - Existing tests pass
  - UI aligns with M3 guidelines and vibrant theme requirements

