# HomeBot for Android

Kotlin and Jetpack Compose, one module, Android 13 and later. It follows the iPad app in `../apple`: same theme, same
server, laid out for one hand.

- Build: `./gradlew assembleRelease` (JDK 21). Copy `private.properties.example` to `private.properties` first; that file
  is never committed, and an APK built with it carries the key, so do not share the APK.
- Tests: `./gradlew testDebugUnitTest`.
- Sample home and other homes: the app shows only what `GET /api/home-layout` lists, as the iPad app does.
- By hand: a build with `-Ptesting` takes `am start … --es page kitchen --es option kitchen:Fish --es theme dark
  --ez demo true`, or `--es server http://localhost:8397 --es key test-key` for `../apple/fakebot.py`.
  `-PoverLock` shows the app above the lock screen. Never install either as the daily app.
- `tools/icons.py` makes the icons and `ui/Symbols.kt`.
- The talk backdrop's noise uses whole numbers only. A fraction-based hash shows hard seams on the Pixel's chip.

## Beside the iPad app

Everything is here: Home, Today, Kitchen and cooking along, Lights, Routines, Air, Power, Monitor, Camera, Music, Cinema,
Printer with the 3D model, System, AI costs, Talk with cards and camera, Ask, Rest, Welcome, setup, sample home.

Different on purpose:

- Cinema, not Music, sits in the bar at the bottom. Music is under All: on the phone it is mostly run from Spotify.
- One column in portrait, two in landscape. Menus are sheets from the bottom.
- No dictation button in the Music box: the keyboard has one.
- "Talks in the app" on the costs page counts the iPad and the phone together, as the server does.
