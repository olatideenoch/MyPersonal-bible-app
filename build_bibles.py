"""Rebuild app/static/data/<code>.json.gz from a clone of github.com/seven1m/open-bibles.
Usage: python build_bibles.py path/to/open-bibles
"""
import gzip, json, re, sys
import xml.etree.ElementTree as ET
from app.bible.books import BIBLE_BOOKS

CODES = ("GEN EXO LEV NUM DEU JOS JDG RUT 1SA 2SA 1KI 2KI 1CH 2CH EZR NEH EST JOB PSA PRO ECC SNG ISA JER LAM "
         "EZK DAN HOS JOL AMO OBA JON MIC NAM HAB ZEP HAG ZEC MAL MAT MRK LUK JHN ACT ROM 1CO 2CO GAL EPH PHP "
         "COL 1TH 2TH 1TI 2TI TIT PHM HEB JAS 1PE 2PE 1JN 2JN 3JN JUD REV").split()
FILES = {"web": "eng-web.usfx.xml", "asv": "eng-asv.zefania.xml", "bbe": "eng-bbe.usfx.xml",
         "darby": "eng-darby.zefania.xml", "dra": "eng-dra.usfx.xml"}
SKIP = {"f", "x", "fe", "s", "h", "toc", "id", "ide", "rem", "mt", "ms", "mr", "r", "d", "sp", "NOTE", "note"}
NAMES = [b["name"] for b in BIBLE_BOOKS]


def parse(path):
    out, at = {}, {"b": None, "c": None, "v": None}

    def add(text):
        if text and at["v"]:
            out[at["b"]][at["c"]][at["v"]] += text

    def walk(el):
        tag = el.tag
        if tag in ("book", "BIBLEBOOK"):
            i = (CODES.index(el.get("id")) if el.get("id") in CODES else -1) if tag == "book" else int(el.get("bnumber")) - 1
            if not 0 <= i < 66:
                return
            at.update(b=NAMES[i], c=None, v=None)
            out[at["b"]] = {}
        elif tag in ("c", "CHAPTER"):
            at.update(c=el.get("id") or el.get("cnumber"), v=None)
            out[at["b"]][at["c"]] = {}
        elif tag in ("v", "VERS"):
            at["v"] = re.match(r"\d+", el.get("id") or el.get("vnumber")).group()
            out[at["b"]][at["c"]].setdefault(at["v"], "")
        elif tag == "ve":
            at["v"] = None
        if tag not in SKIP:
            add(el.text)
            for child in el:
                walk(child)
                add(child.tail)
        if tag == "VERS":
            at["v"] = None

    walk(ET.parse(path).getroot())
    return {b: {c: [[n, " ".join(t.split())] for n, t in vs.items() if t.strip()] for c, vs in ch.items()}
            for b, ch in out.items()}


for code, name in FILES.items():
    data = parse(f"{sys.argv[1]}/{name}")
    with gzip.open(f"app/static/data/{code}.json.gz", "wt", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False)
    print(code, len(data), sum(map(len, data.values())), sum(len(v) for b in data.values() for v in b.values()))
    print("  ", data["John"]["3"][15][1][:75], "|", data["Psalms"]["23"][0][1][:50])
