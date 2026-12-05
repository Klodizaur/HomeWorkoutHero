🇵🇱 Polski: [README.pl.md](README.pl.md)

<p align="center">
  <img src="client/public/logo.png" alt="HomeWorkoutHero logo" width="120"/>
</p>
<h1 align="center">HomeWorkoutHero</h1>
<p align="center"><b>Your workout videos, your plan, your pace.</b><br/>A free, self-hosted home workout planner that runs on your own computer.</p>

<p align="center">
  <a href="https://homeworkouthero.com">Website</a> ·
  <a href="https://github.com/Klodizaur/HomeWorkoutHero/releases">Download</a> ·
  <a href="https://bigdeckit.gitbook.io/homeworkouthero">Guide</a> ·
  <a href="https://bigdeckit.gitbook.io/homeworkouthero-pl">Poradnik (PL)</a>
</p>

![HomeWorkoutHero home screen](./screenshots/home.jpg)

## What is it?

You've got a folder full of workout videos (or a bunch of YouTube favourites) and a plan in your head or in a spreadsheet. HomeWorkoutHero puts them together: pick a plan, hit **Start**, and today's workout plays. It keeps track of where you are, what you did, and how it went.

No accounts, no subscriptions, no cloud. Everything stays on your computer.

## Get it

Grab the latest **macOS** (Apple Silicon) `.dmg` or **Windows** `.exe` from the [Releases page](https://github.com/Klodizaur/HomeWorkoutHero/releases). Install, open, point it at your videos folder, done. No terminal needed.

New here? The [guide](https://bigdeckit.gitbook.io/homeworkouthero) walks you through everything ([po polsku tutaj](https://bigdeckit.gitbook.io/homeworkouthero-pl)).

## A quick tour

### Plans that fit your life

Build your own plan, import one from a spreadsheet, or grab a free one. Run a **Main** plan and an **Extra** plan side by side, like a strength program plus a daily stretch.

![Your plans](./screenshots/plans.jpg)

### Free plans, ready to go

Browse the free plans library right in the app (or on [homeworkouthero.com/plans](https://homeworkouthero.com/plans)) and add one with a click. Plans in your language show up first, and you can filter by language in the full library.

![Free plans library](./screenshots/free-plans.jpg)

### Plan builder

Drag videos into days, add activities like "walk 30 min", or drop in a placeholder when you haven't picked a video yet. Set your own **workout rhythm**: 3 on / 1 off, 5 on / 2 off, whatever works. There's an optional AI helper too if you want a head start.

![Plan builder](./screenshots/builder.jpg)

### Calendar

See what's coming in **Tape**, **Week** or **Grid** view.

![Calendar](./screenshots/calendar.jpg)

### Take it easy

Feeling off, on your period, or just need a break? **Swap days** turns the next 1–14 days into rest or lighter days, and the plan shifts around it. No guilt.

![Take it easy](./screenshots/take-it-easy.jpg)

### Built-in player

Plays your local videos and YouTube links. Loop a workout with rest breaks between rounds, then mark it done.

![Player](./screenshots/player.jpg)

### Video library

Point it at a folder and it finds your videos on its own. Tag them, sort them into themes, pin your favourite folders, and search everything. YouTube playlists come in as albums and can check for new videos.

![Video library](./screenshots/library.jpg)

### Workout log

Every workout you finish lands here, with stats, a breakdown of what you trained, and how you felt.

![Workout log](./screenshots/log.jpg)

### Make it yours

8 themes (yes, including Pumpkin Patch 🎃), English and Polish, profiles with an optional PIN for everyone at home, backups, and a daily reminder on desktop.

![Themes](./screenshots/themes.jpg)

## On your phone, tablet or TV

Turn on **Share on your home network** in Settings, then open the app from any phone or tablet on your Wi-Fi. There's also an **Android TV / Fire TV** app, so you can work out in front of the big screen. Grab the APK from [Releases](https://github.com/Klodizaur/HomeWorkoutHero/releases) (see [tv/README.md](tv/README.md) for how to install it).

## Importing from a spreadsheet

Got a plan in Google Sheets or Excel? Export it as `.csv` or `.tsv` and import it. Two example files live in [`example_workout_sheets/`](example_workout_sheets/):

- **One video per row**: a week column, then one cell per workout.
- **Multi-video per day**: each day is a column, each row is a part (warm up, exercise 1, cool down…).

A few tips:

- Name cells like your video files, so the app can match them ("30min Cardio" → `30min Cardio.mp4`).
- Leave a cell empty or put `—` for a rest day.
- Imported plans aren't started straight away. Start one when you're ready and pick the date.
- Tip: give an AI assistant the example file and your video list and ask it to fill in a plan in the same format.

More in the [guide](https://bigdeckit.gitbook.io/homeworkouthero).

## About the videos

HomeWorkoutHero doesn't come with any videos. You bring your own, so please only use stuff you're allowed to use:

- ✅ your own recordings, free or public domain workouts, YouTube links, content you've bought or that its creator lets you use personally
- ❌ pirated programs or paid content you don't have rights to

How you get and use your videos is up to you, and it's on you to respect copyright and the creators' terms.

## For developers

You'll need **Node.js 20+**.

```bash
npm install
```

```bash
npm run dev
```

That starts the server on `http://localhost:3000` and the app on `http://localhost:5173`.

What's where:

- `client/`: the app (React, Vite, TypeScript)
- `server/`: the API (Fastify, SQLite)
- `desktop/`: the macOS/Windows app (Electron), see [desktop/README.md](desktop/README.md)
- `tv/`: the Android TV app, see [tv/README.md](tv/README.md)
- `example_workout_sheets/`: sample import files

Ideas, bugs, pull requests: all welcome. Open an [issue](https://github.com/Klodizaur/HomeWorkoutHero/issues) anytime.

## Help

- 📖 Guide: [English](https://bigdeckit.gitbook.io/homeworkouthero) · [Polski](https://bigdeckit.gitbook.io/homeworkouthero-pl)
- ✉️ Email: [support@homeworkouthero.com](mailto:support@homeworkouthero.com)
- 🐛 Bugs and ideas: [GitHub issues](https://github.com/Klodizaur/HomeWorkoutHero/issues)

## License

**HomeWorkoutHero Community License**. In short:

- ✅ use it, change it, share your changes, contribute back
- ❌ sell it, offer it as a paid service, build a commercial product on it without permission, or remove the credits

Full text in [LICENSE](LICENSE). For commercial licensing: hello@bigdeckit.com.

---

Made with 💪 by **Klaudia Krzos**: [LinkedIn](https://www.linkedin.com/in/klaudiacreativestuff/) · [GitHub](https://github.com/Klodizaur)
