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

- Website: `scripts/make_audio.py` records each chapter with Piper (`de_DE-thorsten-high`), joins them with
  0.7 s pauses and stores the chapter start times. `SAY_DE` in that script holds pronunciations ("KI", "CISO",
  "NVIDIA"); add a word there when the voice misreads it. The page plays the MP3 with chapters, speed, resume
  and lock-screen controls.
- Claude artifact, or no recording: the page reads the same text with the device's own voice, sentence by
  sentence, choosing the best German voice the device has.
- A better voice later: replace `synth_all()` in `scripts/make_audio.py` (for example with a hosted TTS service
  and a repository secret). Nothing else changes.
