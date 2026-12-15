# Flight Log split version

This version keeps the original behavior but splits the front-end into smaller files.

## CSS
- `assets/css/00-base.css`: tokens, map, base panels, scrollbars
- `assets/css/10-ui.css`: tools dropdown, passport nav, year chips, utility actions
- `assets/css/20-dashboard.css`: empty state and dashboard stat cards

## JS
- `assets/js/00-bootstrap-auth.js`: globals, auth, on-demand script loading, airline dictionaries
- `assets/js/10-airports-data.js`: airport data and time zones, paged flight metadata, track cache and flight writes
- `assets/js/15-flight-geometry.js`: route distance and antimeridian-safe GeoJSON
- `assets/js/18-flight-stats.js`: shared flight statistics, selection, and coverage helpers
- `assets/js/20-analytics-dashboard.js`: dashboard render, flight list render
- `assets/js/30-report-charts.js`: charts, passport/report lists, modal toggle helper
- `assets/js/40-map-ui.js`: dashboard UI toggles, Mapbox init, route rendering, animation loop
- `assets/js/50-app-flight-form.js`: app init, add/edit timing, CSV export
- `assets/js/60-fleet-track.js`: fleet radar and route CSV track upload

## Checks

- `node --test tests/*.test.cjs`
- `python -m pip install requests` followed by `python -m unittest discover -s tests`

## Flight Wrapped

Open **飛行回顧 Flight Wrapped** next to Full Report or visit `wrapped.html` on the application origin. See [implementation and browser evidence](docs/wrapped/README.md).
