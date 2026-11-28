#!/usr/bin/env python3
"""Record the Morning Briefing: turn data/export/briefings/<date>.json into public/briefing/<date>.mp3.

The publish-data Action runs this after merging the inbox. It reads each chapter with Piper (an open-source
neural voice that runs on the build machine: no account, no API key), joins the chapters with short pauses and
notes where each one starts, so the page can show chapters and jump between them.

  python3 scripts/make_audio.py --needed data/export public    prints yes or no: is there an edition to record?
  python3 scripts/make_audio.py data/export public [--voices .voices] [--keep 14]

Writes public/briefing/<date>.mp3, data/audio/<date>.json (length, chapter marks, a hash of the text) and, when
the SITE_URL environment variable is set, public/briefing/feed.xml (a podcast feed). Only the newest two editions
are ever recorded, recordings older than --keep editions are deleted, and an edition whose text has not changed
is skipped. It only reads JSON and writes audio and JSON; it never executes anything it reads.

Needs: pip install piper-tts, and ffmpeg on the PATH. TTS_FAKE=1 writes silence instead of speech (for tests).
"""
import hashlib, json, os, re, subprocess, sys, glob, wave, urllib.request
from datetime import datetime, timezone
from email.utils import format_datetime
from xml.sax.saxutils import escape

DATE = re.compile(r'^\d{4}-\d{2}-\d{2}$')
VOICES = {'de': os.environ.get('PIPER_VOICE_DE', 'de_DE-thorsten-high'), 'en': os.environ.get('PIPER_VOICE_EN', 'en_US-lessac-high')}
RECORD_NEWEST = 2
GAP = 0.7          # seconds of silence between chapters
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


def spoken(text, lang):
    """The text as the voice should read it: one line, typographic marks the voice trips over removed."""
    t = re.sub(r'\s+', ' ', str(text)).strip()
    t = t.replace('„', '').replace('“', '').replace('”', '').replace('"', '').replace('»', '').replace('«', '')
    t = t.replace('–', ', ').replace('—', ', ').replace('…', '.')
    if lang == 'de':
        for k in sorted(SAY_DE, key=len, reverse=True):
            if re.match(r'^\w', k) and re.search(r'\w$', k):
                t = re.sub(r'(?<!\w)' + re.escape(k) + r'(?!\w)', SAY_DE[k], t)
            else:
                t = t.replace(k, SAY_DE[k])
        t = re.sub(r'(?<![\d.])(\d{1,2})\.(\d{1,2})\.(\d{1,2})(?![\d.])', r'\1 Punkt \2 Punkt \3', t)  # version 5.3.2
        t = re.sub(r'(\d)\.(\d{3})(?!\d)', r'\1\2', t)  # 12.500 is twelve thousand five hundred, not a date
    return re.sub(r'\s+', ' ', re.sub(r'\s+([,.!?])', r'\1', t)).strip()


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
        texts = [spoken(s.get('say') or s.get('text'), lang) for s in segs]
        if sum(len(t) for t in texts) > MAX_CHARS:
            continue
        digest = hashlib.sha256(json.dumps([lang, VOICES[lang], texts], ensure_ascii=False).encode('utf-8')).hexdigest()[:16]
        out.append({'day': day, 'doc': doc, 'lang': lang, 'texts': texts, 'hash': digest})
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


def synth_all(texts, model, tmp):
    """One WAV per chapter. Returns the file paths."""
    paths = [os.path.join(tmp, 'seg%02d.wav' % i) for i in range(len(texts))]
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
        model = None if os.environ.get('TTS_FAKE') else ensure_voice(VOICES[lang], voices)
        parts = synth_all(e['texts'], model, tmp)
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
                        '-codec:a', 'libmp3lame', '-b:a', '48k', '-id3v2_version', '3',
                        '-metadata', 'title=' + title, '-metadata', 'artist=Tech Trend Radar',
                        '-metadata', 'album=Morning Briefing', mp3 + '.tmp.mp3'], check=True, timeout=600)
        os.replace(mp3 + '.tmp.mp3', mp3)
    os.makedirs(audio, exist_ok=True)
    meta = {'file': 'briefing/%s.mp3?v=%s' % (day, e['hash'][:8]), 'seconds': round(pos, 1), 'bytes': os.path.getsize(mp3),
            'marks': marks, 'voice': 'fake' if os.environ.get('TTS_FAKE') else VOICES[lang], 'hash': e['hash'],
            'at': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}
    with open(os.path.join(audio, day + '.json'), 'w', encoding='utf-8') as fh:
        json.dump(meta, fh, ensure_ascii=False, indent=2)
        fh.write('\n')
    print('Recorded %s: %d chapters, %.0f s, %d KB' % (day, len(marks), pos, meta['bytes'] // 1024))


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
