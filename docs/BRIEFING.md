# The Morning Briefing

One short edition every morning, written by the daily scan and read aloud. It is a personal briefing in the style of
a newspaper's morning letter: one voice, a clear thread, and for every story the answer to "so what?".

## Editorial rules

The edition is heard, not read: in the car, in the kitchen, on the way to the first meeting. Write it the way a
good podcast host talks to one listener who is short of time and knows the trade.

**Language: Denglisch, the way IT people in Germany really talk.**
- German sentences, English terms of the trade. Cloud, Agent, Release, Rollout, Patch, Deadline, Roadmap, Use Case,
  Gateway, Secrets, Budget stay English. Never translate stiffly: "CLI-Tool", not "Kommandozeilenwerkzeug"; "CMS",
  not "Redaktionssystem"; "Security-Update", not "Sicherheitsaktualisierung".
- Product, company and programme names in their original form. Address the listener with "Sie".
- No officialese and no noun chains. Verbs carry the sentence. "AWS deckelt die Kosten", not "Es erfolgt eine
  Deckelung der Kosten durch AWS".

**For the ear.**
- One thought per sentence, rarely more than 18 words. Put the news first, the source after ("…, berichtet The
  Hacker News").
- No brackets, lists, slashes, URLs, CVE numbers or version strings. Say "eine kritische Lücke in PingIDM", not
  the identifier; the identifier is in the story below the chapter.
- Numbers as one says them, rounded, at most two per sentence: "drei von vier", "gut sechshundert Firmen",
  "bis Montag, den 14. Dezember".
- Vary the rhythm: a short sentence after two longer ones. A question now and then. No formula that returns every
  day ("Zu prüfen ist", "Kurz notiert, und zwar").

**Every main story has four beats.**
1. The hook: one sentence that says why this matters to a technology leader in retail today.
2. What happened: the fact, the number, the date, the source.
3. What it means for stores, supply chain, platforms or budget. Concrete, not "bleibt spannend".
4. The next step: one thing to ask, check or decide this week, in plain words, and whose desk it belongs on.

**The edition has a thread.** The greeting names the day and teases the stories in two or three sentences, like a
radio opener. Chapters hand over to each other ("Vom Budget zur Security: …"). The sign-off is one or two
sentences, never the same two days running.

**No shop talk.** Nothing about the scan itself: no pages that could not be opened, no budgets, no "wir holen
nach". If only a report about a source was read, the attribution says so in passing ("laut Handelsblatt") and that
is enough. What could not be verified is left out and goes into the scan note.

**Rules that do not bend.**
- Length: 550 to 750 words, about four to five minutes. Five to seven chapters: greeting, two or three main
  stories, "Kurz notiert", "Der Blick nach vorn", sign-off.
- Every factual claim comes from a story in the radar's feed (new that morning or from the last days) that was
  opened at its source. Forecasts are called forecasts, vendor claims are called claims, each with one short
  word, not a paragraph. No invented quotes.
- The site and its repository are public: never name the reader, an employer or anything personal.
- A quiet day gets a shorter edition, never filler. No edition is better than an unverified one.

**`say`: when the voice needs help.** The neural voice reads German with English terms well. Where a written
form would still be misread, give the chapter a `say` text: the same chapter in spoken spelling ("Typo drei",
"S A P", "Version vierzehn"). `text` stays the form one reads on the page.

## Data

`briefings/<YYYY-MM-DD>` (database) and `data/export/briefings/<date>.json` (repository):

```
{ "date": "2026-11-28", "at": "<ISO time written>", "lang": "de", "title": "<headline of the day>",
  "segments": [
    { "kind": "intro",   "text": "..." },
    { "kind": "story",   "head": "<chapter title>", "text": "<paragraphs split by a blank line>",
      "t": "<trend id>", "news": ["<feed item id>", "..."], "say": "<optional: spoken wording if it must differ>" },
    { "kind": "short",   "head": "Kurz notiert", "text": "...", "news": ["..."] },
    { "kind": "outlook", "head": "Der Blick nach vorn", "text": "...", "t": "<trend id>" },
    { "kind": "outro",   "text": "..." } ] }
```

`t` makes the radar fly to that trend while the chapter plays; `news` are the stories shown under the chapter
(and marked as read when it has been heard). Heads are shown, not spoken.

## Sound

- Website: `scripts/make_audio.py` records each chapter paragraph by paragraph, joins them with pauses (0.4 s
  between paragraphs, 0.9 s between chapters), levels the loudness and stores the chapter start times. The page
  plays the MP3 with chapters, speed, resume and lock-screen controls. It also keeps the recording in memory, so
  jumping between chapters works on any host, also one that does not answer range requests.
- Voices, best first. The first one that is configured and reads every chapter is used for the whole edition:
  1. **Gemini TTS**: repository secret `GEMINI_API_KEY` (a free key from Google AI Studio, no payment details).
     The free quota is small (about ten requests a day, three a minute); an edition needs one request per chapter,
     so the script paces itself. Optional repository variables: `GEMINI_VOICE` (default `Charon`), `GEMINI_TTS_MODEL`.
  2. **Azure AI Speech**: secret `AZURE_SPEECH_KEY` and variable `AZURE_SPEECH_REGION` (for example
     `germanywestcentral`); free tier of 0.5 million characters a month. Optional `AZURE_VOICE_DE`.
  3. **Edge voices** (the default): the open-source `edge-tts` library reads with the neural voices of Microsoft
     Edge's "Read aloud". No account and no key. Default voice `de-DE-FlorianMultilingualNeural`; repository
     variables `EDGE_VOICE_DE` (for example `de-DE-SeraphinaMultilingualNeural`, `de-DE-ConradNeural`,
     `de-DE-KatjaNeural`) and `EDGE_RATE` (for example `+5%`) change it. It is an online service without a
     guarantee; `EDGE_TTS=off` skips it.
  4. **Piper** (`de_DE-thorsten-high`): open source, runs on the build machine, needs nothing; the fallback.
     `SAY_DE` in the script holds its pronunciations ("KI", "CISO", "NVIDIA").
  Secrets and variables live under Settings, Secrets and variables, Actions. After adding one, run the
  `publish-data` workflow by hand (Actions, publish-data, Run workflow) to re-record the newest edition, or wait
  for the next morning. `data/audio/<date>.json` shows which voice read an edition.
- Claude artifact, or no recording: the page reads the same text with the device's own voice, sentence by
  sentence, choosing the best German voice the device has.
