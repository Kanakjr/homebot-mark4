<div align="center">

# HomeBot

**One calm place for the whole home.**<br>
Lamps, air, power, music, the 3D printer: see it, tap it, or just say it.

[Website](https://kanakjr.github.io/homebot-mark4/) · [Setup](docs/setup.md) · [Plugins](docs/plugins.md) · [How it works](docs/architecture.md)

<img src="docs/images/home.webp" alt="The HomeBot iPad app: a room with its lamps, light sliders, air, power, a camera and music" width="100%">

</div>

## What it does

- **Talk to it.** A live voice conversation that can switch lamps, set timers, read the sensors and put charts or a recipe on the screen.
- **Rooms, not switches.** Five modes, from Bright to Goodnight, and colours that suit every lamp.
- **Looks after itself.** Turns off forgotten lamps, clears dusty air, and leaves alone what you changed by hand.
- **Cooks with you.** Dinner for tonight and the week, a shopping list, and one step at a time on every screen, with the timer.
- **Remembers the day.** Power, air, doors and lamps as charts, by day, week or month.
- **Watches the server too.** Containers, backups, the network and anything that needs attention, on one System page.
- **Only what you have.** Nine plugins, all optional. What your home lacks never appears.
- **Runs at home.** Your own server, database and keys.

| | |
|---|---|
| ![Asking about a finished 3D print](docs/images/talk.webp) | ![Music as a turntable and tapes](docs/images/music.webp) |
| **Talk**: it looks through the camera and answers | **Music**: what is on, and what fits the mood |
| ![Films to carry on with, and picks for tonight](docs/images/cinema.webp) | ![A printed model in 3D with both cameras](docs/images/printer.webp) |
| **Cinema**: carry on, or pick something for tonight | **Printer**: the model in 3D, as it grows |
| ![Containers, backups and tunnel addresses of a sample home](docs/images/server.webp) | ![A week of a sample home in bars](docs/images/insights.webp) |
| **Server** (sample home): containers, tunnel and backups | **Insights** (sample home): what the week was like, and what the AI cost |

**The Kitchen** (sample home) picks tonight's dinner and shows how to load and set the cooker. Of its 28 dishes, 18 are made for a combi cooker and 10 need only a pan.

<img src="docs/images/kitchen.webp" alt="Tonight's dinner on the iPad: the cooker loaded and set, other dishes, the next days and what is missing" width="100%">

**On Android** it is the same home, laid out for one hand.

<img src="docs/images/android.webp" alt="The Android app: Home, Kitchen, Talk and Cinema" width="100%">

## Start

You need Docker. A free [Gemini key](https://aistudio.google.com/apikey) adds talking and chat.

```bash
git clone https://github.com/Kanakjr/homebot-mark4.git && cd homebot-mark4
cp .env.example .env        # fill in HOMEBOT_API_KEY and DB_PASSWORD
docker compose up -d
```

Open <http://localhost:3001>. The home is empty until you [add your devices](docs/setup.md#2-add-your-devices).

## Four ways in

| | |
|---|---|
| **iPad app** | The full experience: rooms, talk, charts, a rest screen. SwiftUI, built with Xcode. |
| **Android app** | The same pages and talk, on a phone. Kotlin and Jetpack Compose, for Android 13 and later. |
| **Web dashboard** | The same pages in any browser, from phone to desktop. |
| **Telegram** | Chat, voice notes and quick buttons, for the people you allow. |

## What leaves your home

Devices are controlled from your server, and history and memories are stored there. These go out, and only when you use them:

| Feature | What is sent | To |
|---|---|---|
| Live talking | Your voice, saved memories, the readings it looks up, and a camera picture when you ask it to look | Google Gemini |
| Chat without a local model | Your message and the readings it looks up. Never memories or pictures | Google Gemini |
| Voice notes | The text to speak | Google Gemini or Microsoft Edge |
| Telegram, Spotify, Alexa | What you do there | Those services |
| Bambu printer over the cloud | Printer status and commands. Not needed on your own network | Bambu Lab |

Saved memories can be kept out of talking: `memory: false` in `config/live.local.yaml`.

## The family

- [HomeBot Cinema](https://github.com/Kanakjr/homebot-cinema): films and series for the household
- [Desk Companion](https://github.com/Kanakjr/homebot-desk-companion): a small round screen for your desk

## Licence

[GPL-3.0](LICENSE). Code from others is listed in [THIRD_PARTY.md](THIRD_PARTY.md).
HomeBot is not affiliated with the brands its plugins talk to.
