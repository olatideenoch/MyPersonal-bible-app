"""Scripture search over the bundled Bibles: whole-word ranking, exact phrases in
quotes, book/testament filters and paging. No network or API key needed."""
import re
import unicodedata
from functools import lru_cache

from app.content import _load

VERSIONS = {'kjv': 'KJV', 'web': 'WEB', 'asv': 'ASV', 'yoruba': 'Yorùbá'}


def normalise(text):
    """Lower case without accents or punctuation, so 'olorun' finds 'Ọlọ́run'."""
    text = unicodedata.normalize('NFKD', text.lower())
    text = ''.join(c for c in text if not unicodedata.combining(c))
    return ' '.join(re.sub(r"[^\w\s]", ' ', re.sub(r"['’]", '', text)).split())


@lru_cache(maxsize=4)
def _index(version):
    data = _load(version + '.json.gz') or {}
    if 'books' in data:
        books = [(b['name'], [list(enumerate(c, 1)) for c in b['chapters']]) for b in data['books']]
    else:
        books = [(name, [data[name][k] for k in sorted(data[name], key=int)]) for name in data]
    rows = []
    for number, (name, chapters) in enumerate(books):
        slug = name.lower().replace(' ', '-')
        for chapter, verses in enumerate(chapters, 1):
            for verse, text in verses:
                if text:
                    rows.append((number, slug, name, chapter, int(str(verse).split('-')[0]), text,
                                 ' %s ' % normalise(text)))
    return rows


def _passage(query, version):
    """Verses for a reference such as "John 3:16", "Ps 23" or "1 Cor 13:4-7"."""
    m = re.match(r'^\s*([1-3]?\s*[^\d:]+?)\s*(\d+)(?:\s*:\s*(\d+)(?:\s*-\s*(\d+))?)?\s*$', query)
    if not m:
        return []
    name = normalise(m[1]).replace(' ', '')
    name = {'ps': 'psalms', 'psalm': 'psalms', 'jn': 'john', 'songofsongs': 'songofsolomon'}.get(name, name)
    rows = _index(version)
    slugs = list(dict.fromkeys(r[1] for r in _index('kjv')))  # English names, canonical order
    match = [i for i, s in enumerate(slugs) if s.replace('-', '') == name] or \
            [i for i, s in enumerate(slugs) if len(name) > 2 and s.replace('-', '').startswith(name)]
    if not match:
        return []
    first = int(m[3] or 1)
    last = int(m[4] or m[3] or 999)
    return [(0, r) for r in rows if r[0] == match[0] and r[3] == int(m[2]) and first <= r[4] <= last]


def search_bible(query, version='kjv', scope='all', sort='best', limit=20, offset=0):
    version = version if version in VERSIONS else 'kjv'
    exact = len(query.strip()) > 2 and query.strip()[0] in '"“' and query.strip()[-1] in '"”'
    phrase = normalise(query[:100])
    words = phrase.split()
    found, partial = [], False
    passage = [] if exact else _passage(query, version)
    if passage:
        found, sort = passage, 'bible'
    elif words:
        rows = [r for r in _index(version)
                if scope == 'all' or (scope == 'ot' and r[0] < 39) or (scope == 'nt' and r[0] >= 39) or scope == r[1]]
        for row in rows:
            low = row[6]
            if ' %s ' % phrase in low:
                score = 3000
            elif exact:
                continue
            elif all(' ' + w in low for w in words):  # word or start of a word
                score = 1000 + 300 * sum(' %s ' % w in low for w in words) // len(words)
            else:
                continue
            found.append((score - min(len(low), 500) // 5, row))
        if not found and not exact and len(words) > 1:
            partial = True
            for row in rows:
                hits = sum(' %s ' % w in row[6] for w in words if len(w) > 3)
                if hits:
                    found.append((hits * 1000 - min(len(row[6]), 500) // 5, row))
    if sort == 'best':
        found.sort(key=lambda f: -f[0])
    limit, offset = max(1, min(limit, 50)), max(0, offset)
    return {
        'total': len(found), 'partial': partial, 'version': version, 'offset': offset,
        'terms': [] if passage else [phrase] if exact else words,
        'results': [{'reference': '%s %d:%d' % (r[2], r[3], r[4]), 'text': r[5], 'slug': r[1],
                     'chapter': r[3], 'verse': r[4]} for _, r in found[offset:offset + limit]],
    }
