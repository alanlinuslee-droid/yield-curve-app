"""Build a static copy of the app (no Python server needed) into ./_site.

    python build_static.py [output_dir]

Writes index.html, data.json (Treasury nominal and real curves since 1990/2003, EFFR,
Shiller's monthly S&P 500 data) and manifest.json. Needs xlrd for the Shiller file.
Used by the GitHub Pages workflow; also handy for any static host.
"""
import json
import os
import shutil
import sys
from datetime import datetime, timezone

import server

out = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else "_site")
os.makedirs(out, exist_ok=True)

rows = server.load_range(server.FIRST_YEAR, force=True)
try:
    equity = server.load_shiller(force=True)
except Exception as e:  # keep the build going without the Equities tab
    print(f"warning: Shiller data unavailable ({e})")
    equity = None
payload = {
    "tenors": server.tenor_list(),
    "real": server.real_list(),
    "rows": rows,
    "equity": equity,
    "source": "U.S. Treasury daily par yield curve rates; EFFR from the Federal Reserve Bank of New York",
    "firstYear": server.FIRST_YEAR,
    "built": datetime.now(timezone.utc).isoformat(timespec="minutes"),
}
with open(os.path.join(out, "data.json"), "w", encoding="utf-8") as f:
    json.dump(payload, f, separators=(",", ":"))

for name in ("index.html", "app.js"):
    shutil.copy(os.path.join(server.STATIC, name), os.path.join(out, name))
with open(os.path.join(out, "manifest.json"), "w", encoding="utf-8") as f:
    json.dump({"name": "US yield curve", "short_name": "Yield curve", "start_url": ".",
               "display": "standalone", "background_color": "#ffffff", "theme_color": "#111111"}, f)
print(f"Built {out}: {len(rows)} days, latest {rows[-1][0]}")
