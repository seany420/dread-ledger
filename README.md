# Dread Ledger

A horror film library you rank, write in, and publish from. It runs in the browser. No server, no account, no build step.

## Open it

**Phone or computer:** https://seany420.github.io/dread-ledger/

Put it on your home screen so it opens like an app, full screen, and works without signal:
- **iPhone (Safari):** Share button > Add to Home Screen.
- **Android (Chrome):** menu > Add to Home screen (or Install app).

### Sync between phone and laptop

Turn on **Settings > Sync across devices** on each device. It saves your library to a private GitHub repo (`dread-ledger-data`) and pulls it onto every connected device:
- Syncs when you open the app, a few seconds after you edit, and when you switch away.
- If the same film was edited on 2 devices, the most recent edit wins.
- Every sync is a commit, so the data repo's history is a dated backup you can roll back to.
- Only films you've touched sync. Each device imports the full catalogue on its own.
- The token stays on the device and can only reach that one repo. Before every remote sync, the app checks that the repository is private, is not the app's own repository, and does not publish a GitHub Pages site.

Without sync, each browser keeps its own copy. You can still move data with **Download full backup** and **Restore backup**.

## What it does

**Library.** Starts with ~500 essential horror films (1920 to 2025) so it works offline on day 1. **Settings > Import the full catalogue** pulls every horror film on record:
- **Wikidata** (no key): every film tagged horror or a horror subgenre. Tens of thousands of titles.
- **TMDB** (free key): every film in TMDB's horror genre, with posters, synopses, and popularity.

Search by title, director, actor, or year. Filter by seen, watchlist, subgenre, lens. Every film carries a decade tag, and a row of decade chips filters the library in one tap. "Surprise me" picks something unseen from whatever filter you're in.

**Film pages.** Opening a film fetches its details: director, writers, cast, runtime, country, synopsis, full plot (from Wikipedia), poster (from TMDB or Wikipedia). Edit anything by hand. Links out to IMDb, Letterboxd, JustWatch, and Does the Dog Die.

**Your response.** Every film gets the same structured questions, so your notes line up across films:
first hit, the monster really, the scene, the clinical read, what survives, craft, verdict. These 7 replaced an earlier list of 14; answers to the old questions stay on each film and show up inside the question that replaced them.
Plus a 0 to 10 rating, 1 to 5 scores (dread, craft, burnout relevance, nihilism quotient, rewatchability), watch dates, content notes, private notes, and a free-form critique. Edit the questions and score names in Settings.

**Talk it through.** Tap "Talk it through" on a film and the app reads each question out loud, writes down your answer, and moves on when you say "next." Say "repeat" to hear the question again, "back" for the previous one, "scratch that" to drop your last phrase, or "done" to stop. It starts at the first unanswered question, covers your lens notes and the critique, and keeps the screen awake. Turn off "Read questions aloud" to just see the prompts.

**Voice typing.** Every writing box also has its own mic button. Say "comma," "period," "question mark," or "new paragraph" for punctuation, and "next question" to move down the page. The mic stays on as you move between boxes and through pauses. Where a browser has no built-in speech recognition, the button points you to the keyboard's own mic key.

**Lenses.** 17 clinical and philosophical lenses (burnout, optimistic nihilism, existential givens, terror management, grief and ambiguous loss, trauma, moral injury, caregiver fatigue, family systems, disaster and displacement, why we watch, and more). Tag a film and that lens's prompts and a notes box appear. Each lens has starter references.

**Rankings.** One ordered list of everything you've seen. "Place" slots a new film in with a few head-to-head questions (binary insertion, about 6 questions at 50 films, 7 at 100). Drag, nudge, or jump to a position. "Sort by my rating" seeds the list if you're starting with a backlog.

**Decades.** Rankings filter by decade (your top '70s, your top '80s), with each film's spot in its decade and overall. Moving a film inside a decade moves it in the overall list too. Film pages show "#2 of your 1980s films," Stats shows the best of each decade, and the ranked list exports by decade.

**Studio.** Turns answers into:
- Blog / Substack post
- Essay scaffold, with [TODO] markers where answers are missing
- Podcast run sheet with segment timings, plus show notes
- Short social posts
- A prompt for Claude that asks for a draft in your voice from only your notes
- Theme compilation: every film under one lens, ranked, as a chapter seed
- Ranked list post (top 5, 10, 13, 31, all)

Copy as Markdown or HTML, or download .md, .html, .txt.

**Voice check.** Flags em dashes, banned words and phrases, negative parallelisms, uncontracted forms, spelled-out numbers, "represents," and paragraphs over 3 sentences. One button swaps dashes for commas. Rules are editable in Settings.

**Stats.** Seen count, words written, writing pipeline (not started, notes, drafted, published), watches per month, rating spread, decades, subgenres, lenses, directors, and blind spots.

**Data in and out.** Full JSON backup and restore (merge or replace). CSV spreadsheets. All writing as one Markdown file. Letterboxd import (ratings.csv, diary.csv, watched.csv) and a Letterboxd-ready export.

## TMDB key (optional, recommended)

1. Make a free account at themoviedb.org.
2. Settings > API > request a developer key (personal use).
3. Paste the "API Key" or "API Read Access Token" into **Settings > TMDB key**.

The key stays in your browser.

## Files

```
index.html        app shell
sw.js             offline support
manifest.webmanifest  home screen app settings
icons/            home screen icons
css/styles.css    styles (dark and light themes)
js/seed.js        starter catalogue
js/lenses.js      questions, scores, subgenres, lenses, voice rules
js/db.js          IndexedDB storage
js/sources.js     Wikidata, Wikipedia, TMDB
js/export.js      blog, essay, podcast, CSV, voice checker
js/sync.js        GitHub sync storage
js/dictation.js   voice typing
js/app.js         views and state
```

Film data comes from Wikidata (CC0), Wikipedia (CC BY-SA), and TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB.
