"""Build app/static/data/red-{kjv,web}.json (words of Jesus) from the public-domain
marked texts at github.com/seven1m/open-bibles.
Usage: python build_redletters.py <eng-kjv.osis.xml> <eng-web.usfx.xml>"""
import gzip, json, re, sys
import xml.etree.ElementTree as ET

IDS = ('GEN EXO LEV NUM DEU JOS JDG RUT 1SA 2SA 1KI 2KI 1CH 2CH EZR NEH EST JOB PSA PRO ECC SNG ISA JER LAM '
       'EZK DAN HOS JOL AMO OBA JON MIC NAM HAB ZEP HAG ZEC MAL MAT MRK LUK JHN ACT ROM 1CO 2CO GAL EPH PHP '
       'COL 1TH 2TH 1TI 2TI TIT PHM HEB JAS 1PE 2PE 1JN 2JN 3JN JUD REV').split()
OSIS = {'Matt': 'MAT', 'Mark': 'MRK', 'Luke': 'LUK', 'John': 'JHN', 'Acts': 'ACT', '1Cor': '1CO', '2Cor': '2CO', 'Rev': 'REV'}


def letters(s):
    return re.sub(r'[^a-z0-9]', '', s.lower())


def extract(path):
    out, state = {}, {'ref': None, 'red': 0, 'book': None, 'ch': None, 'new': True}

    def add(text):
        if text and state['red'] and state['ref']:
            parts = out.setdefault(state['ref'], [])
            if state['new'] or not parts:
                parts.append('')
                state['new'] = False
            parts[-1] += text

    def walk(e):
        tag, a = e.tag.split('}')[-1], e.attrib
        if tag in ('note', 'f', 'x', 'title', 's', 'rdg'):
            return
        if tag == 'book':
            state['book'] = a.get('id')
        elif tag == 'c':
            state['ch'] = a.get('id')
        elif tag == 'v':
            state.update(ref=(state['book'], state['ch'], a.get('id')), new=True)
        elif tag == 've' or (tag == 'verse' and 'eID' in a):
            state['ref'] = None
        elif tag == 'verse':
            book, ch, v = a['osisID'].split()[0].split('.')
            state.update(ref=(OSIS.get(book), ch, v), new=True)
        milestone = tag == 'q' and a.get('who') == 'Jesus' and 'sID' in a
        if milestone:
            state.update(red=1, new=True, q=a['sID'])
        if tag == 'q' and a.get('eID') and a['eID'] == state.get('q'):
            state['red'] = 0
        inside = tag == 'wj' or (tag == 'q' and a.get('who') == 'Jesus' and not milestone and 'eID' not in a)
        if inside:
            state['red'] += 1
            state['new'] = True
        add(e.text)
        for child in e:
            walk(child)
            add(child.tail)
        if inside:
            state['red'] -= 1

    walk(ET.parse(path).getroot())
    return out


for name, path in zip(('kjv', 'web'), sys.argv[1:3]):
    bible = json.load(gzip.open('app/static/data/%s.json.gz' % name))
    if 'books' in bible:  # the KJV file has its own layout
        bible = {b['name']: {str(i): [[str(n), t] for n, t in enumerate(c, 1)] for i, c in enumerate(b['chapters'], 1)} for b in bible['books']}
    books = list(bible)
    data, total, found = {}, 0, 0
    for (book, ch, v), parts in extract(path).items():
        if book not in IDS:
            continue
        title = books[IDS.index(book)]
        text = letters(dict((str(n), t) for n, t in bible[title].get(ch, [])).get(v, ''))
        parts = [' '.join(p.split()) for p in parts if letters(p)]
        total += len(parts)
        found += sum(letters(p) in text for p in parts)
        if parts:
            data['%s|%s|%s' % (title.lower().replace(' ', '-'), ch, v)] = parts
    json.dump(data, open('app/static/data/red-%s.json' % name, 'w'), ensure_ascii=False, separators=(',', ':'))
    print(name, len(data), 'verses;', found, 'of', total, 'phrases match the app text')
