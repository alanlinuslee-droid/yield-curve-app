# US yield curve app

A web page with three tabs, all driven by one reference date (type it, pick it, or drag the slider)
and compared with 1, 3, 6, 12, 24 or 36 months earlier.

- **Curve**: fed funds (EFFR) and Treasury yields from 1M to 30Y, 2s10s and 5s30s.
- **Inflation**: TIPS breakevens (nominal minus real yield), the 5y5y forward and real yields.
- **Equities**: S&P 500 earnings yield (CAPE, total-return CAPE or trailing P/E) against the 10Y
  nominal, 10Y TIPS, or 10Y minus the past 10 years' inflation.

## Online copy

`.github/workflows/pages.yml` rebuilds the data and publishes the site to GitHub Pages on weekdays.
To update it by hand: **Actions > Build and publish yield curve > Run workflow** (works on a phone).
GitHub pauses the schedule after 60 days without repository activity; re-enable it on the same page.

## Run locally

    pip install -r requirements.txt
    python server.py

Then open http://localhost:8765 (or double-click `run.bat` on Windows).
`python build_static.py` writes the static site to `_site/`.

## Data

- U.S. Treasury daily par yield curve (from 1990) and par real yield curve (from 2003), home.treasury.gov
- Effective federal funds rate (from 2000), Federal Reserve Bank of New York
- Monthly S&P 500 price, earnings, CPI and CAPE, Robert J. Shiller, shillerdata.com

For information only, not investment advice.
