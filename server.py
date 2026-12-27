"""US Treasury yield curve viewer.

Run:  python server.py   then open http://localhost:8765
Data: US Treasury daily par yield curve rates (home.treasury.gov) and the
New York Fed's effective federal funds rate (EFFR, from 2000), Treasury daily
real (TIPS) par yields (from 2003) and Robert Shiller's monthly S&P 500 data
(shillerdata.com) for earnings yields. No API keys. Standard library only,
except xlrd (pip install xlrd) to read Shiller's .xls; without it the
Equities tab is unavailable and everything else still works.
"""
import csv
import io
import json
import os
import sys
import threading
import time
import urllib.request
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

PORT = int(os.environ.get("PORT", "8765"))
ROOT = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(ROOT, "cache")
STATIC = os.path.join(ROOT, "static")
FIRST_YEAR = 1990
CURRENT_TTL = 30 * 60  # refetch the current year's file after 30 minutes

URL = ("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/"
       "daily-treasury-rates.csv/{y}/all?type=daily_treasury_yield_curve"
       "&field_tdr_date_value={y}&page&_format=csv")

EFFR_URL = ("https://markets.newyorkfed.org/api/rates/unsecured/effr/search.json"
            "?startDate={y}-01-01&endDate={y}-12-31")
EFFR_FIRST_YEAR = 2000

REAL_URL = URL.replace("type=daily_treasury_yield_curve", "type=daily_treasury_real_yield_curve")
REAL_FIRST_YEAR = 2003
# Treasury real (TIPS) par yield columns -> key; appended after TENORS in each row
REAL = [("5 YR", "R5Y", 5), ("7 YR", "R7Y", 7), ("10 YR", "R10Y", 10), ("20 YR", "R20Y", 20), ("30 YR", "R30Y", 30)]

SHILLER_PAGE = "https://shillerdata.com/"
SHILLER_TTL = 24 * 3600

# Column name in Treasury's CSV -> (key, maturity in years). EFFR is filled from the NY Fed.
TENORS = [
    ("EFFR", "EFFR", 1 / 365),
    ("1 Mo", "1M", 1 / 12), ("1.5 Month", "6W", 1.5 / 12), ("2 Mo", "2M", 2 / 12),
    ("3 Mo", "3M", 0.25), ("4 Mo", "4M", 4 / 12), ("6 Mo", "6M", 0.5),
    ("1 Yr", "1Y", 1), ("2 Yr", "2Y", 2), ("3 Yr", "3Y", 3), ("5 Yr", "5Y", 5),
    ("7 Yr", "7Y", 7), ("10 Yr", "10Y", 10), ("20 Yr", "20Y", 20), ("30 Yr", "30Y", 30),
]

_lock = threading.Lock()
_years = {}  # year -> (fetched_at, rows)


def _get(url, timeout=60):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 yield-curve-app"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def _download(year, url=URL):
    return _get(url.format(y=year)).decode("utf-8-sig")


def _parse(text, cols=TENORS):
    rows = []
    if not text.lstrip().startswith("Date"):  # Treasury answers a missing year with an HTML 404 page
        return rows
    for rec in csv.DictReader(io.StringIO(text)):
        d = datetime.strptime(rec["Date"], "%m/%d/%Y").date().isoformat()
        ys = []
        for col, _, _ in cols:
            v = (rec.get(col) or "").strip()
            try:
                ys.append(float(v))
            except ValueError:
                ys.append(None)
        rows.append([d, ys])
    rows.sort()
    return rows


def load_year(year, force=False, real=False):
    today = date.today()
    current = year == today.year
    if real and year < REAL_FIRST_YEAR:
        return []
    path = os.path.join(CACHE, f"{'real-' if real else ''}{year}.csv")
    ck = (real, year)
    with _lock:
        hit = _years.get(ck)
    if hit and not force and (not current or time.time() - hit[0] < CURRENT_TTL):
        return hit[1]
    text = None
    if not force and os.path.exists(path):
        age = time.time() - os.path.getmtime(path)
        if not current or age < CURRENT_TTL:
            with open(path, encoding="utf-8") as f:
                text = f.read()
    if text is None:
        try:
            text = _download(year, REAL_URL if real else URL)
            os.makedirs(CACHE, exist_ok=True)
            with open(path, "w", encoding="utf-8") as f:
                f.write(text)
        except Exception as e:  # offline: fall back to a stale cache
            if os.path.exists(path):
                print(f"warning: using cached {year} ({e})", file=sys.stderr)
                with open(path, encoding="utf-8") as f:
                    text = f.read()
            else:
                raise
    rows = _parse(text, REAL if real else TENORS)
    with _lock:
        _years[ck] = (time.time(), rows)
    return rows


_effr = {}  # year -> (fetched_at, {date: rate})


def load_effr_year(year, force=False):
    if year < EFFR_FIRST_YEAR:
        return {}
    current = year == date.today().year
    path = os.path.join(CACHE, f"effr-{year}.json")
    with _lock:
        hit = _effr.get(year)
    if hit and not force and (not current or time.time() - hit[0] < CURRENT_TTL):
        return hit[1]
    raw = None
    if not force and os.path.exists(path) and (not current or time.time() - os.path.getmtime(path) < CURRENT_TTL):
        with open(path, encoding="utf-8") as f:
            raw = f.read()
    if raw is None:
        try:
            req = urllib.request.Request(EFFR_URL.format(y=year), headers={"User-Agent": "Mozilla/5.0 yield-curve-app"})
            with urllib.request.urlopen(req, timeout=60) as r:
                raw = r.read().decode("utf-8")
            os.makedirs(CACHE, exist_ok=True)
            with open(path, "w", encoding="utf-8") as f:
                f.write(raw)
        except Exception as e:
            print(f"warning: EFFR {year} unavailable ({e})", file=sys.stderr)
            if not os.path.exists(path):
                return {}
            with open(path, encoding="utf-8") as f:
                raw = f.read()
    rates = {r["effectiveDate"]: r["percentRate"] for r in json.loads(raw).get("refRates", [])}
    with _lock:
        _effr[year] = (time.time(), rates)
    return rates


def load_range(start_year, force=False):
    years = list(range(max(FIRST_YEAR, start_year), date.today().year + 1))
    this_year = date.today().year
    with ThreadPoolExecutor(max_workers=6) as ex:
        parts = list(ex.map(lambda y: load_year(y, force and y == this_year), years))
        effr_parts = list(ex.map(lambda y: load_effr_year(y, force and y == this_year), [years[0] - 1] + years))
        real_parts = list(ex.map(lambda y: _safe_real(y, force and y == this_year), years))
    real = {d: ys for part in real_parts for d, ys in part}
    blank = [None] * len(REAL)
    rows = [[d, list(ys) + real.get(d, blank)] for part in parts for d, ys in part]
    # EFFR for each Treasury date: that day's rate, or the latest one up to 5 days before
    # (the NY Fed publishes it the next business morning)
    effr = sorted((d, v) for part in effr_parts for d, v in part.items())
    j, last = 0, None
    for row in rows:
        while j < len(effr) and effr[j][0] <= row[0]:
            last = effr[j]
            j += 1
        if last and (date.fromisoformat(row[0]) - date.fromisoformat(last[0])).days <= 5:
            row[1][0] = last[1]
    return rows


def _safe_real(year, force):
    try:
        return load_year(year, force, real=True)
    except Exception as e:  # real yields are optional: the curve still works without them
        print(f"warning: real yields {year} unavailable ({e})", file=sys.stderr)
        return []


def tenor_list():
    return [{"key": k, "years": y} for _, k, y in TENORS]


def real_list():
    return [{"key": k, "years": y} for _, k, y in REAL]


_shiller = None  # (fetched_at, payload)


def load_shiller(force=False):
    """Monthly S&P 500 data from Shiller's ie_data.xls.

    Returns {"rows": [[YYYY-MM, P, E, CAPE, TR_CAPE, GS10, CPI], ...], ...}.
    E is trailing 12-month reported earnings (blank for the latest months).
    """
    global _shiller
    if _shiller and not force and time.time() - _shiller[0] < SHILLER_TTL:
        return _shiller[1]
    import xlrd  # optional dependency
    path = os.path.join(CACHE, "ie_data.xls")
    fresh = os.path.exists(path) and time.time() - os.path.getmtime(path) < SHILLER_TTL
    if force or not fresh:
        try:
            page = _get(SHILLER_PAGE, 60).decode("utf-8", "replace")
            import re
            m = re.search(r'(?:https?:)?//[^"\']+/ie_data\.xls[^"\']*', page)
            if not m:
                raise RuntimeError("ie_data.xls link not found on shillerdata.com")
            link = m.group(0)
            raw = _get(("https:" + link) if link.startswith("//") else link, 120)
            if raw[:4] != b"\xd0\xcf\x11\xe0":
                raise RuntimeError("download is not an .xls file")
            os.makedirs(CACHE, exist_ok=True)
            with open(path, "wb") as f:
                f.write(raw)
        except Exception as e:
            if not os.path.exists(path):
                raise
            print(f"warning: using cached Shiller data ({e})", file=sys.stderr)
    sh = xlrd.open_workbook(path).sheet_by_name("Data")
    num = lambda v: float(v) if isinstance(v, (int, float)) and v != "" else None
    rows = []
    for r in range(sh.nrows):
        d = sh.cell_value(r, 0)
        if not isinstance(d, float) or d < 1800:
            continue
        ym = f"{d:.2f}".replace(".", "-")  # 2026.1 means October -> 2026-10
        vals = [num(sh.cell_value(r, c)) for c in (1, 3, 12, 14, 6, 4)]  # P, E, CAPE, TR CAPE, GS10, CPI
        if vals[0] is None:
            continue
        rows.append([ym] + [None if v is None else round(v, 4) for v in vals])
    notes = [str(sh.cell_value(r, c)).strip() for r in range(max(0, sh.nrows - 3), sh.nrows) for c in range(sh.ncols)]
    payload = {"rows": rows, "notes": [n for n in notes if n and not n.replace(".", "").isdigit()][:4],
               "source": "Robert J. Shiller, shillerdata.com (ie_data.xls)"}
    _shiller = (time.time(), payload)
    return payload


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=STATIC, **kw)

    def log_message(self, fmt, *args):
        if args and "/api/" in str(args[0]):
            super().log_message(fmt, *args)

    def do_GET(self):
        u = urlparse(self.path)
        if u.path == "/api/curves":
            q = parse_qs(u.query)
            try:
                start = int(q.get("start", [date.today().year - 5])[0])
                rows = load_range(start, force=q.get("refresh") == ["1"])
                body = json.dumps({
                    "tenors": tenor_list(),
                    "real": real_list(),
                    "rows": rows,
                    "source": "U.S. Treasury daily par yield curve rates; EFFR from the Federal Reserve Bank of New York",
                    "firstYear": FIRST_YEAR,
                }, separators=(",", ":")).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
            except Exception as e:
                body = json.dumps({"error": str(e)}).encode()
                self.send_response(502)
                self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return
        if u.path == "/api/equity":
            q = parse_qs(u.query)
            try:
                body = json.dumps(load_shiller(force=q.get("refresh") == ["1"]), separators=(",", ":")).encode()
                self.send_response(200)
            except ImportError:
                body = json.dumps({"error": "the xlrd package is missing: run  pip install xlrd"}).encode()
                self.send_response(502)
            except Exception as e:
                body = json.dumps({"error": str(e)}).encode()
                self.send_response(502)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return
        return super().do_GET()


if __name__ == "__main__":
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    url = f"http://localhost:{PORT}"
    print(f"Yield curve app running at {url}  (Ctrl+C to stop)")
    if "--no-browser" not in sys.argv:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
