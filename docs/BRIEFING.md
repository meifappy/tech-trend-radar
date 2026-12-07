# The Morning Briefing

One short edition every morning, written by the daily scan and read aloud. It is a personal briefing in the style of
a newspaper's morning letter: one voice, a clear thread, and for every story the answer to "so what?".

## Editorial rules

- Language: German, written for the ear. Short sentences, no brackets, no lists, numbers the way one says them
  ("drei von vier", "bis Mittwoch, den 2. Dezember"). English terms only where there is no German one.
- Length: 550 to 750 words, about four to five minutes. Five to seven chapters: greeting with the day's thread,
  two or three main stories, "Kurz notiert", "Der Blick nach vorn", sign-off.
- Every factual claim comes from a story in the radar's feed (new that morning or from the last days) that was
  opened at its source. Forecasts are called forecasts, vendor claims are called claims. No invented quotes.
- Every main story ends with what a technology leader in retail should check or decide.
- The site and its repository are public: never name the reader, an employer or anything personal.
- A quiet day gets a shorter edition, never filler. No edition is better than an unverified one.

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
