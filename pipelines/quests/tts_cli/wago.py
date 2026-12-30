"""The client's own tables (DB2), read from the cache pipelines/lib/wago.mjs keeps for every
pipeline, under its file names; fetched from wago.tools when the cache lacks one.

BUILD and ERA_BUILD are the builds wago.mjs pins (tests/test_compendium_tables.py holds them equal).
"""
import csv
import os
import urllib.request

WAGO_CACHE = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
                          "lib", "cache", "wago")
# Forever's client (wago.tools' wowf), and Classic Era's.
BUILD = "1.60.1.70959"
ERA_BUILD = "1.15.9.69109"


def table(name, locale="enUS", build=BUILD):
    os.makedirs(WAGO_CACHE, exist_ok=True)
    path = os.path.join(WAGO_CACHE, f"{name}-{locale}-{build}.csv")
    if not os.path.exists(path):
        url = f"https://wago.tools/db2/{name}/csv?build={build}&locale={locale}"
        request = urllib.request.Request(url, headers={"User-Agent": "curl/8.0"})
        with urllib.request.urlopen(request) as response, open(path, "wb") as out:
            out.write(response.read())
    with open(path, encoding="utf-8") as f:
        return list(csv.DictReader(f))
