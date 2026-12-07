#!/usr/bin/env python3
"""Record the Morning Briefing: turn data/export/briefings/<date>.json into public/briefing/<date>.mp3.

The publish-data Action runs this after merging the inbox. It reads each chapter paragraph by paragraph with a
neural voice, joins paragraphs and chapters with natural pauses, evens out the loudness and notes where each
chapter starts, so the page can show chapters and jump between them.

Voices, best first; the first one that is configured and works reads the whole edition:
  1. Gemini TTS    needs GEMINI_API_KEY (free key from Google AI Studio; the free quota is small but enough for
                   one edition a day). Voice: GEMINI_VOICE (default Charon), model: GEMINI_TTS_MODEL.
  2. Azure Speech  needs AZURE_SPEECH_KEY and AZURE_SPEECH_REGION (free tier: 0.5 million characters a month).
                   Voice: AZURE_VOICE_DE (default de-DE-FlorianMultilingualNeural).
  3. Edge voices   needs nothing: the open-source edge-tts library reads with the neural voices of Microsoft Edge's
                   "Read aloud" (no account, no key). Voice: EDGE_VOICE_DE (default de-DE-FlorianMultilingualNeural),
                   speed: EDGE_RATE (for example +5%). It is an online service without a guarantee, so:
  4. Piper         needs nothing and runs on the build machine; the fallback when the services above fail.
                   EDGE_TTS=off skips step 3 and makes Piper the default.

  python3 scripts/make_audio.py --needed data/export public    prints yes or no: is there an edition to record?
  python3 scripts/make_audio.py data/export public [--voices .voices] [--keep 14]

Writes public/briefing/<date>.mp3, data/audio/<date>.json (length, chapter marks, a hash of the text) and, when
the SITE_URL environment variable is set, public/briefing/feed.xml (a podcast feed). Only the newest two editions
are ever recorded, recordings older than --keep editions are deleted, and an edition whose text has not changed
is skipped. It only reads JSON and writes audio and JSON; it never executes anything it reads.

Needs: pip install edge-tts piper-tts, and ffmpeg on the PATH. TTS_FAKE=1 writes silence instead of speech (for tests).
"""
import asyncio, base64, hashlib, json, os, re, subprocess, sys, glob, time, wave, urllib.request, urllib.error
from datetime import datetime, timezone
from email.utils import format_datetime
from xml.sax.saxutils import escape

DATE = re.compile(r'^\d{4}-\d{2}-\d{2}$')
VOICES = {'de': os.environ.get('PIPER_VOICE_DE', 'de_DE-thorsten-high'), 'en': os.environ.get('PIPER_VOICE_EN', 'en_US-lessac-high')}
RECORD_NEWEST = 2
GAP = 0.9          # seconds of silence between chapters
PARA_GAP = 0.4     # seconds of silence between the paragraphs of a chapter
EDGE_VOICES = {'de': ['de-DE-FlorianMultilingualNeural', 'de-DE-ConradNeural'], 'en': ['en-GB-RyanNeural', 'en-US-AndrewMultilingualNeural']}
MAX_CHARS = 20000  # an edition is a few minutes of speech; anything far beyond that is a mistake

# How the German voice should say what it would otherwise misread. Whole words only, case-sensitive.
SAY_DE = {
    'KI': 'K I', 'AI': 'Ä I', 'CIO': 'C I O', 'CIOs': 'C I Os', 'CISO': 'Sieso', 'CISOs': 'Siesos', 'CTO': 'C T O',
    'CEO': 'C E O', 'IT': 'I T', 'EU': 'E U', 'USA': 'U S A', 'BSI': 'B S I', 'NIS2': 'Niss zwei', 'NIS-2': 'Niss zwei',
    'DORA': 'Dora', 'GPU': 'G P U', 'GPUs': 'G P Us', 'LLM': 'L L M', 'LLMs': 'L L Ms', 'API': 'A P I', 'APIs': 'A P Is',
    'SaaS': 'Sass', 'NVIDIA': 'Enwiddia', 'Nvidia': 'Enwiddia', 'OpenAI': 'Open Ä I', 'AWS': 'A W S', 'SAP': 'S A P',
    'NIST': 'Nist', 'ENISA': 'Enisa', 'CISA': 'Sisa', 'PQC': 'P Q C', 'vs.': 'gegen', 'z. B.': 'zum Beispiel',
    'z.B.': 'zum Beispiel', 'u. a.': 'unter anderem', 'bzw.': 'beziehungsweise', 'ca.': 'circa', 'Mrd.': 'Milliarden',
    'Mio.': 'Millionen', '%': ' Prozent', '&': ' und ', '§': 'Paragraf ',
}


# The neural voices (Edge, Azure, Gemini) speak German with English terms on their own. They only get help with
# signs and written short forms; spelling words out letter by letter would make them sound worse.
SAY_NEURAL_DE = {
    'NIS2': 'NIS 2', 'NIS-2': 'NIS 2', 're:Invent': 'Re-Invent', 'TYPO3': 'Typo 3', 'KRITIS': 'Kritis', 'vs.': 'gegen',
    'z. B.': 'zum Beispiel', 'z.B.': 'zum Beispiel', 'u. a.': 'unter anderem', 'bzw.': 'beziehungsweise', 'ca.': 'circa',
    'd. h.': 'das heißt', 'd.h.': 'das heißt', 'Mrd.': 'Milliarden', 'Mio.': 'Millionen', 'inkl.': 'inklusive',
    '24/7': 'rund um die Uhr', '%': ' Prozent', '&': ' und ', '§': 'Paragraf ', '€': ' Euro', '$': ' Dollar',
}


def spoken(text, lang, table=None):
    """The text as the voice should read it: one line, typographic marks the voice trips over removed."""
    table = SAY_DE if table is None else table
    t = re.sub(r'\s+', ' ', str(text)).strip()
    t = t.replace('„', '').replace('“', '').replace('”', '').replace('"', '').replace('»', '').replace('«', '')
    t = t.replace('–', ', ').replace('—', ', ').replace('…', '.')
    if lang == 'de':
        for k in sorted(table, key=len, reverse=True):
            if re.match(r'^\w', k) and re.search(r'\w$', k):
                t = re.sub(r'(?<!\w)' + re.escape(k) + r'(?!\w)', table[k], t)
            else:
                t = t.replace(k, table[k])
        t = re.sub(r'(?<![\d.])(\d{1,2})\.(\d{1,2})\.(\d{1,2})(?![\d.])', r'\1 Punkt \2 Punkt \3', t)  # version 5.3.2
        t = re.sub(r'(\d)\.(\d{3})(?!\d)', r'\1\2', t)  # 12.500 is twelve thousand five hundred, not a date
    return re.sub(r'\s+', ' ', re.sub(r'\s+([,.!?])', r'\1', t)).strip()


def engines():
    """Voices to try, best first. Hosted voices need a key in the environment (a repository secret)."""
    if os.environ.get('TTS_FAKE'):
        return ['fake']
    out = []
    if os.environ.get('GEMINI_API_KEY'):
        out.append('gemini')
    if os.environ.get('AZURE_SPEECH_KEY') and re.match(r'^[a-z0-9]+$', os.environ.get('AZURE_SPEECH_REGION', '')):
        out.append('azure')
    if os.environ.get('EDGE_TTS', '').lower() not in ('off', '0', 'no'):
        out.append('edge')
    return out + ['piper']


def voice_of(engine, lang):
    if engine == 'gemini':
        return os.environ.get('GEMINI_VOICE') or 'Charon'
    if engine == 'azure':
        return (os.environ.get('AZURE_VOICE_DE') or 'de-DE-FlorianMultilingualNeural') if lang == 'de' else (os.environ.get('AZURE_VOICE_EN') or 'en-GB-RyanNeural')
    if engine == 'edge':
        return os.environ.get('EDGE_VOICE_' + lang.upper()) or EDGE_VOICES[lang][0]
    return 'fake' if engine == 'fake' else VOICES[lang]


def write_wav(path, pcm, rate):
    with wave.open(path, 'wb') as wf:
        wf.setnchannels(1); wf.setsampwidth(2); wf.setframerate(rate)
        wf.writeframes(pcm)


def plausible(pcm, rate, text):
    """A recording far shorter or longer than the text can be is a cut-off or a runaway: reject it."""
    secs = len(pcm) / (2.0 * rate)
    if secs < len(text) / 30.0 or secs > len(text) / 4.0 + 5:
        raise RuntimeError('implausible length: %.0f s for %d characters' % (secs, len(text)))


def post(url, body, headers):
    req = urllib.request.Request(url, data=body, headers=headers, method='POST')
    try:
        with urllib.request.urlopen(req, timeout=240) as r:
            return r.read()
    except urllib.error.HTTPError as e:
        raise RuntimeError('HTTP %d %s' % (e.code, e.read(300).decode('utf-8', 'replace').replace('\n', ' '))) from None


def synth_gemini(texts, lang, tmp):
    """Gemini TTS: one request per chapter, paced for the free tier (3 requests a minute)."""
    key, voice = os.environ['GEMINI_API_KEY'], voice_of('gemini', lang)
    models = [m for m in (os.environ.get('GEMINI_TTS_MODEL'), 'gemini-3.1-flash-tts-preview', 'gemini-2.5-flash-preview-tts') if m]
    style = ('Du moderierst ein Tech-Briefing am Morgen für IT-Führungskräfte. Sprich natürlich, warm und zügig wie ein guter '
             'Podcast-Host: klare Betonung, lebendige Satzmelodie, kleine Pausen zwischen den Gedanken, nie monoton. '
             'Englische Fachbegriffe, Produkt- und Firmennamen sprichst du englisch aus, alles andere deutsch. '
             'Lies genau diesen Text vor:\n\n' if lang == 'de'
             else 'You host a morning tech briefing for technology leaders. Speak naturally, warmly and briskly like a good '
                  'podcast host, with clear emphasis and short pauses between thoughts. Read exactly this text:\n\n')
    paths, model = [], None
    for i, t in enumerate(texts):
        body = json.dumps({'contents': [{'parts': [{'text': style + t}]}], 'generationConfig': {
            'responseModalities': ['AUDIO'], 'speechConfig': {'voiceConfig': {'prebuiltVoiceConfig': {'voiceName': voice}}}}}).encode('utf-8')
        if i:
            time.sleep(float(os.environ.get('GEMINI_PAUSE', 21)))
        last = None
        for m in ([model] if model else models):
            for attempt in range(2):
                try:
                    raw = post('https://generativelanguage.googleapis.com/v1beta/models/%s:generateContent' % m, body,
                               {'Content-Type': 'application/json', 'x-goog-api-key': key})
                    part = next(p['inlineData'] for p in json.loads(raw)['candidates'][0]['content']['parts'] if 'inlineData' in p)
                    data, mime = base64.b64decode(part['data']), str(part.get('mimeType', ''))
                    if data[:4] == b'RIFF':
                        rate, data = int.from_bytes(data[24:28], 'little'), data[data.find(b'data') + 8:]
                    else:
                        rate = int((re.search(r'rate=(\d+)', mime) or [0, 24000])[1])
                    plausible(data, rate, t)
                    model, last = m, None
                    break
                except Exception as err:
                    last = err
                    if 'HTTP 404' in str(err) or 'HTTP 400' in str(err):
                        break                      # unknown model name: try the next one
                    if attempt == 0:
                        time.sleep(float(os.environ.get('GEMINI_RETRY', 40)))
            if last is None:
                break
        if last is not None:
            raise RuntimeError('chapter %d: %s' % (i + 1, last))
        path = os.path.join(tmp, 'g%02d.wav' % i)
        write_wav(path, data, rate)
        paths.append(path)
    return paths, 'gemini:%s:%s' % (model, voice)


def synth_azure(texts, lang, tmp):
    """Azure AI Speech (neural voices), one request per chapter."""
    key, region, voice = os.environ['AZURE_SPEECH_KEY'], os.environ['AZURE_SPEECH_REGION'], voice_of('azure', lang)
    paths = []
    for i, t in enumerate(texts):
        ssml = "<speak version='1.0' xml:lang='%s'><voice name='%s'>%s</voice></speak>" % ('de-DE' if lang == 'de' else 'en-GB', escape(voice), escape(t))
        raw = post('https://%s.tts.speech.microsoft.com/cognitiveservices/v1' % region, ssml.encode('utf-8'),
                   {'Ocp-Apim-Subscription-Key': key, 'Content-Type': 'application/ssml+xml',
                    'X-Microsoft-OutputFormat': 'riff-24khz-16bit-mono-pcm', 'User-Agent': 'tech-trend-radar'})
        if raw[:4] != b'RIFF' or raw.find(b'data') < 0:
            raise RuntimeError('chapter %d: no audio returned' % (i + 1))
        rate, pcm = int.from_bytes(raw[24:28], 'little'), raw[raw.find(b'data') + 8:]
        plausible(pcm, rate, t)
        path = os.path.join(tmp, 'a%02d.wav' % i)
        write_wav(path, pcm, rate)
        paths.append(path)
    return paths, 'azure:' + voice


def read_wav(path):
    with wave.open(path, 'rb') as wf:
        return (wf.getnchannels(), wf.getsampwidth(), wf.getframerate()), wf.readframes(wf.getnframes())


def join_paragraphs(groups, tmp, prefix):
    """groups: per chapter, the WAV files of its paragraphs. Returns one WAV per chapter, paragraphs set apart by a pause."""
    out = []
    for i, files in enumerate(groups):
        fmt, frames = None, []
        for k, f in enumerate(files):
            cur, data = read_wav(f)
            if fmt is None:
                fmt = cur
            elif cur != fmt:
                raise RuntimeError('chapter %d: paragraphs differ in audio format' % (i + 1))
            if k:
                frames.append(b'\x00' * (int(fmt[2] * PARA_GAP) * fmt[0] * fmt[1]))
            frames.append(data)
        path = os.path.join(tmp, '%s%02d.wav' % (prefix, i))
        with wave.open(path, 'wb') as wf:
            wf.setnchannels(fmt[0]); wf.setsampwidth(fmt[1]); wf.setframerate(fmt[2])
            wf.writeframes(b''.join(frames))
        out.append(path)
    return out


def synth_edge(paras, lang, tmp):
    """edge-tts (open source): the neural voices of Microsoft Edge's Read aloud. One request per paragraph."""
    import edge_tts
    rate = os.environ.get('EDGE_RATE') or '+0%'
    if not re.match(r'^[+-]\d{1,2}%$', rate):
        rate = '+0%'
    names = [os.environ.get('EDGE_VOICE_' + lang.upper())] + EDGE_VOICES[lang]
    names = [n for i, n in enumerate(names) if n and re.match(r'^[A-Za-z]{2}-[A-Za-z]{2}-\w+$', n) and n not in names[:i]]

    async def say(text, voice, path):
        await asyncio.wait_for(edge_tts.Communicate(text, voice, rate=rate).save(path), 120)

    last = None
    for voice in names:                 # one voice for the whole edition; the next one only if this one fails
        try:
            groups = []
            for i, ps in enumerate(paras):
                files = []
                for k, t in enumerate(ps):
                    mp3, wav = os.path.join(tmp, 'e%02d_%02d.mp3' % (i, k)), os.path.join(tmp, 'e%02d_%02d.wav' % (i, k))
                    for attempt in range(3):
                        try:
                            asyncio.run(say(t, voice, mp3))
                            break
                        except Exception:
                            if attempt == 2:
                                raise
                            time.sleep(4 * (attempt + 1))
                    subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-i', mp3, '-ac', '1', '-ar', '24000',
                                    '-c:a', 'pcm_s16le', wav], check=True, timeout=120)
                    fmt, pcm = read_wav(wav)
                    plausible(pcm, fmt[2], t)
                    files.append(wav)
                groups.append(files)
            return join_paragraphs(groups, tmp, 'e'), 'edge:' + voice
        except Exception as err:
            last = err
            print('::warning::Edge voice %s failed: %s' % (voice, str(err)[:200]))
    raise RuntimeError(str(last))


def paragraphs(text):
    return [p for p in (re.sub(r'\s+', ' ', x).strip() for x in re.split(r'\n\s*\n', str(text))) if p]


def load(path):
    with open(path, encoding='utf-8') as fh:
        return json.load(fh)


def editions(export):
    out = []
    for f in sorted(glob.glob(os.path.join(export, 'briefings', '*.json')), reverse=True):
        day = os.path.splitext(os.path.basename(f))[0]
        if not DATE.match(day):
            continue
        try:
            doc = load(f)
        except (ValueError, OSError):
            continue
        segs = [s for s in (doc.get('segments') or []) if isinstance(s, dict) and str(s.get('text') or '').strip()] if isinstance(doc, dict) else []
        if not segs:
            continue
        lang = 'en' if doc.get('lang') == 'en' else 'de'
        texts = [spoken(s.get('say') or s.get('text'), lang) for s in segs]          # for Piper: spelled out
        neural = SAY_NEURAL_DE if lang == 'de' else {}
        paras = [paragraphs(s.get('say') or s.get('text')) for s in segs]            # for the pauses between paragraphs
        plain = [' '.join(spoken(p, lang, neural) for p in ps) for ps in paras]      # for the neural voices
        if sum(len(t) for t in texts) > MAX_CHARS:
            continue
        first = engines()[0]
        digest = hashlib.sha256(json.dumps([4, lang, first, voice_of(first, lang), plain], ensure_ascii=False).encode('utf-8')).hexdigest()[:16]
        out.append({'day': day, 'doc': doc, 'lang': lang, 'texts': texts, 'plain': plain, 'paras': paras, 'hash': digest})
    return out


def todo(export, public):
    audio = os.path.join(os.path.dirname(os.path.abspath(export)), 'audio')
    out = []
    for e in editions(export)[:RECORD_NEWEST]:
        meta = os.path.join(audio, e['day'] + '.json')
        mp3 = os.path.join(public, 'briefing', e['day'] + '.mp3')
        done = False
        if os.path.exists(meta) and os.path.exists(mp3):
            try:
                done = load(meta).get('hash') == e['hash']
            except (ValueError, OSError):
                done = False
        if not done:
            out.append(e)
    return out


def ensure_voice(name, voices):
    """Fetch the voice model once (the Action caches the folder)."""
    os.makedirs(voices, exist_ok=True)
    model = os.path.join(voices, name + '.onnx')
    if os.path.exists(model) and os.path.exists(model + '.json'):
        return model
    try:
        subprocess.run([sys.executable, '-m', 'piper.download_voices', name], cwd=voices, check=True, timeout=600)
    except (subprocess.SubprocessError, OSError):
        pass
    if not (os.path.exists(model) and os.path.exists(model + '.json')):
        m = re.match(r'^([a-z]{2})_([A-Z]{2})-([A-Za-z0-9_]+)-([a-z_]+)$', name)
        if not m:
            raise RuntimeError('unknown voice name: ' + name)
        base = 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/%s/%s_%s/%s/%s/%s' % (m[1], m[1], m[2], m[3], m[4], name)
        for ext in ('.onnx', '.onnx.json'):
            urllib.request.urlretrieve(base + ext, os.path.join(voices, name + ext))
    return model


def synth_all(texts, model, tmp, prefix='seg'):
    """One WAV per text. Returns the file paths."""
    paths = [os.path.join(tmp, '%s%03d.wav' % (prefix, i)) for i in range(len(texts))]
    if os.environ.get('TTS_FAKE'):
        for p, t in zip(paths, texts):
            with wave.open(p, 'wb') as wf:
                wf.setnchannels(1); wf.setsampwidth(2); wf.setframerate(22050)
                wf.writeframes(b'\x00\x00' * int(22050 * max(0.5, len(t) / 900)))
        return paths
    from piper import PiperVoice
    voice = PiperVoice.load(model)
    for p, t in zip(paths, texts):
        with wave.open(p, 'wb') as wf:
            if hasattr(voice, 'synthesize_wav'):
                voice.synthesize_wav(t, wf)   # piper-tts 1.3 and later
            else:
                voice.synthesize(t, wf)       # piper-tts 1.2
    return paths


def record(e, public, audio, voices):
    import tempfile
    day, lang = e['day'], e['lang']
    with tempfile.TemporaryDirectory() as tmp:
        parts = used = None
        for eng in engines():       # the first voice that reads every chapter wins; one voice per edition
            try:
                if eng == 'gemini':
                    parts, used = synth_gemini(e['plain'], lang, tmp)
                elif eng == 'azure':
                    parts, used = synth_azure(e['plain'], lang, tmp)
                elif eng == 'edge':
                    parts, used = synth_edge([[spoken(p, lang, SAY_NEURAL_DE if lang == 'de' else {}) for p in ps] for ps in e['paras']], lang, tmp)
                elif eng == 'piper':
                    flat = [(i, spoken(p, lang)) for i, ps in enumerate(e['paras']) for p in ps]
                    wavs = synth_all([t for _, t in flat], ensure_voice(VOICES[lang], voices), tmp, 'p')
                    parts = join_paragraphs([[w for (i, _), w in zip(flat, wavs) if i == n] for n in range(len(e['paras']))], tmp, 'seg')
                    used = 'piper:' + VOICES[lang]
                else:
                    parts = synth_all(e['texts'], None, tmp)
                    used = 'fake'
                break
            except Exception as err:
                parts = None
                print('::warning::Voice %s could not read %s: %s' % (eng, day, str(err)[:300]))
        if not parts:
            raise RuntimeError('no voice could read this edition')
        marks, frames, fmt = [], [], None
        pos = 0.0
        for i, p in enumerate(parts):
            with wave.open(p, 'rb') as wf:
                cur = (wf.getnchannels(), wf.getsampwidth(), wf.getframerate())
                if fmt is None:
                    fmt = cur
                elif cur != fmt:
                    raise RuntimeError('chapter %d has another audio format' % i)
                data = wf.readframes(wf.getnframes())
            marks.append(round(pos, 2))
            frames.append(data)
            pos += len(data) / (fmt[0] * fmt[1] * fmt[2])
            if i < len(parts) - 1:
                frames.append(b'\x00' * (int(fmt[2] * GAP) * fmt[0] * fmt[1]))
                pos += GAP
        whole = os.path.join(tmp, 'all.wav')
        with wave.open(whole, 'wb') as wf:
            wf.setnchannels(fmt[0]); wf.setsampwidth(fmt[1]); wf.setframerate(fmt[2])
            wf.writeframes(b''.join(frames))
        os.makedirs(os.path.join(public, 'briefing'), exist_ok=True)
        mp3 = os.path.join(public, 'briefing', day + '.mp3')
        title = str(e['doc'].get('title') or 'Morning Briefing')[:200]
        subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-i', whole, '-ac', '1', '-ar', '24000',
                        '-af', 'loudnorm=I=-17:TP=-1.5:LRA=11',   # even, podcast-level loudness on phone speakers and in the car
                        '-codec:a', 'libmp3lame', '-b:a', '64k', '-id3v2_version', '3',
                        '-metadata', 'title=' + title, '-metadata', 'artist=Tech Trend Radar',
                        '-metadata', 'album=Morning Briefing', mp3 + '.tmp.mp3'], check=True, timeout=600)
        os.replace(mp3 + '.tmp.mp3', mp3)
    os.makedirs(audio, exist_ok=True)
    meta = {'file': 'briefing/%s.mp3?v=%s' % (day, e['hash'][:8]), 'seconds': round(pos, 1), 'bytes': os.path.getsize(mp3),
            'marks': marks, 'voice': used, 'hash': e['hash'],
            'at': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}
    with open(os.path.join(audio, day + '.json'), 'w', encoding='utf-8') as fh:
        json.dump(meta, fh, ensure_ascii=False, indent=2)
        fh.write('\n')
    print('Recorded %s with %s: %d chapters, %.0f s, %d KB' % (day, used, len(marks), pos, meta['bytes'] // 1024))


def prune(public, audio, keep):
    files = sorted(glob.glob(os.path.join(public, 'briefing', '*.mp3')), reverse=True)
    for f in files[keep:]:
        os.remove(f)
        print('Removed old recording ' + os.path.basename(f))


def feed(export, public, audio, site):
    """A podcast feed of the recordings that exist, so the briefing can be followed in any podcast app."""
    site = site.rstrip('/')
    if not re.match(r'^https://[A-Za-z0-9.-]+(/[\w./-]*)?$', site):
        print('SITE_URL is not a plain https address; no podcast feed written')
        return
    items = []
    for e in editions(export):
        mp3 = os.path.join(public, 'briefing', e['day'] + '.mp3')
        meta = os.path.join(audio, e['day'] + '.json')
        if not (os.path.exists(mp3) and os.path.exists(meta)):
            continue
        m = load(meta)
        when = datetime.strptime(e['day'], '%Y-%m-%d').replace(hour=5, tzinfo=timezone.utc)
        secs = int(m.get('seconds') or 0)
        summary = ' '.join(str(s.get('head')) for s in e['doc'].get('segments') or [] if isinstance(s, dict) and s.get('head'))
        items.append('<item><title>%s</title><description>%s</description><guid isPermaLink="false">ttr-briefing-%s-%s</guid>'
                     '<pubDate>%s</pubDate><enclosure url="%s/briefing/%s.mp3" length="%d" type="audio/mpeg"/>'
                     '<itunes:duration>%d</itunes:duration><link>%s/#morning</link></item>'
                     % (escape(str(e['doc'].get('title') or 'Morning Briefing')), escape(summary), e['day'], m.get('hash', '')[:8],
                        format_datetime(when), site, e['day'], os.path.getsize(mp3), secs, site))
    lang = 'de' if not items or editions(export)[0]['lang'] == 'de' else 'en'
    xml = ('<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">'
           '<channel><title>Tech Trend Radar: Morning Briefing</title><link>%s/#morning</link><language>%s</language>'
           '<description>The daily tech briefing of the Tech Trend Radar, read aloud.</description>'
           '<itunes:author>Tech Trend Radar</itunes:author><itunes:explicit>false</itunes:explicit>'
           '<itunes:block>yes</itunes:block>%s</channel></rss>\n' % (site, lang, ''.join(items)))
    with open(os.path.join(public, 'briefing', 'feed.xml'), 'w', encoding='utf-8') as fh:
        fh.write(xml)
    print('Podcast feed: %d episodes' % len(items))


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    opts = sys.argv[1:]
    if len(args) < 2:
        sys.exit(__doc__)
    export, public = args[0], args[1]
    audio = os.path.join(os.path.dirname(os.path.abspath(export)), 'audio')
    if '--needed' in opts:
        print('yes' if todo(export, public) else 'no')
        return
    voices = opts[opts.index('--voices') + 1] if '--voices' in opts else '.voices'
    keep = int(opts[opts.index('--keep') + 1]) if '--keep' in opts else 14
    failed = 0
    for e in todo(export, public):
        try:
            record(e, public, audio, voices)
        except Exception as err:  # one bad edition must not block the site data
            failed += 1
            print('::warning::No recording for %s: %s' % (e['day'], err))
    prune(public, audio, keep)
    site = os.environ.get('SITE_URL', '').strip()
    if site and os.path.isdir(os.path.join(public, 'briefing')):
        feed(export, public, audio, site)
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
