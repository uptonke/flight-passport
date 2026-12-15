# Flight Wrapped

[Desktop scroll sequence](desktop.jpg) · [Mobile WebKit sequence](webkit.jpg)

## Design brief

Self-authored under explicit creative delegation. Keep the application's Traditional Chinese labels, airport codes and English aviation type. Introduce a silver aircraft at daybreak, then put the reader's own routes at the centre of the story. The editorial chapters leave enough time to explore the log. The map gets the longest scroll span. The last screen holds a passport stamp and a way home.

| Moment | Treatment |
| --- | --- |
| Anticipation | Sky and unbranded aircraft move independently around a fixed title. The portrait layout places the aircraft below it. |
| Recognition | A moving point traces the selected period's routes in chronological order. Wind back the accumulated network with the slider or step through one flight at a time. |
| Scale | The distance counts up on a light page alongside the equator comparison, duration and coverage. |
| Discovery | Airport, airline and aircraft rankings lead into the dated log. Expand it eight flights at a time. |
| Arrival | A tilted entry stamp closes the selected period. |

## Integration

- `wrapped.html` uses the existing Supabase session check, metadata pagination, batched track cache, airport dictionary, Turf geometry and dashboard calculations. It reads no backup files. The dashboard and Wrapped both load `18-flight-stats.js`. Wrapped starts at all time and its selector filters the entire story independently of dashboard state.
- `wrapped-map.js` projects the shared route parts over an equirectangular land mask. The largest unused longitude gap sets the seam. The display rounds projected coordinates to four decimals. Distances use the original geometry. The replay distinguishes recorded tracks from airport-based estimates. Flights without geometry stay in the log. The marker represents progress along the projected path, not elapsed flight time.
- `wrapped.js` and `wrapped.css` run only on this page. Native scrolling drives sticky stages and frame-coalesced updates. Only the active route needs a new dash length. Reduced motion removes the extra scroll spans, shows totals and the completed map immediately, and retains manual replay. Short viewports also use unpinned scenes.
- All-time replay loads tracks for the entire selection before displaying it. Initial cost grows with track count and point density. The log is paginated in memory. The three local visual assets total about 350 KiB and the plane uses native lazy loading. The existing Turf and Supabase CDN dependencies still apply.

## Sources

The aircraft and cloud layers are original AI-generated illustrations encoded as WebP. They do not describe an aircraft in the user's log. The PNG is a rasterization of [Natural Earth 1:50m land](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_50m_land.geojson), [public domain](https://www.naturalearthdata.com/about/terms-of-use/). Coastlines are generalized and the projection stretches polar regions.

[Scroll Craft at 75d81f7](https://github.com/nateherkai/scroll-craft/tree/75d81f74e83692add18cd7a8a8e078b8a887a579) informed the approach and visual checks. Its local fingerprint registry was empty. Native CSS, SVG and a page-specific scroll handler cover these scenes without the engine or video tools. No new runtime packages, remote imagery, credentials, paid services or changes to the project license.

## Local validation

Serve the repository root over HTTP. Open the dashboard and follow the Wrapped link. To reproduce the visual checks without production access, intercept the Supabase client script in a browser test and supply a session, paged metadata and track responses from the same local records. Serve the application's pinned Turf and airport dictionary responses locally. Do not publish an HTTP server containing backups.

- The local Playwright runs used the 40 records in the repository's December 14 backup and mocked auth and read responses. An independent haversine sum over the tracks and a duration sum matched all six years and all time. The dashboard also showed 112,853 km. The all-time view showed 151h 27m.
- Chromium at 1440×900 and 375×812 and Linux WebKit 26.5 at 390×844 were captured at entry, middle and exit of the hero, replay and counter, plus the network, journal and close. Additional Chromium layout checks covered 320×568, 768×1024, 1280×720 and 844×390. Early captures showed broken strokes at desktop scale. Using the same SVG units for dashes and geometry fixed the issue in the attached rerun.
- Tested touch scrolling via Chromium input events, wheel scrolling, tap controls, keyboard range input, live reduced-motion switching, all log pages, empty records, one flight, missing fields, true zero duration and signed-out entry. Simulated auth, metadata, track and Turf failures in Chromium. Normal Wrapped fixture runs showed no console errors or failed requests. The isolated dashboard run deliberately blocked Mapbox and remote airline logos. Search, totals and navigation still worked.
- A 375×812 Chromium wheel pass across the map sampled 99 animation-frame intervals with a 16.7 ms median and 16.8 ms p95. No long tasks were observed in that interval. The sum of layout-shift entries there was below 0.001. These local observations do not measure production load time or physical-device performance.
- All scripts passed Node syntax checks. The Node suite passed 11 tests and the Python backup suite passed two. No physical iPhone, live Supabase session or production deployment was used. Before release, check iOS Safari with the address bar expanding and collapsing and confirm sign-in on the intended host.

## Rollback

Revert the feature commit as a unit so that the dashboard script order and statistics implementation return together. No database, backup or configuration changes need reversal.
