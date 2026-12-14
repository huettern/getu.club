# GeTu.club brand files

Source of truth for the GeTu.club look in code. The full brand book lives in the GeTu.club design system (planning side); this folder holds the files the apps use. Logo: the symbol «Bahnen als Barren» (two lanes ending in two bars, a ball on the near lane), decided 2026-12-03.

| Folder | What | Use |
| --- | --- | --- |
| `logo/` | Symbol (`-symbol`, `-symbol-dark`, `-symbol-mono`), wordmark (`-wordmark`, `-wordmark-white`), lockups (`-lockup`, `-lockup-white`, `-lockup-stacked`). SVG, wordmark outlined, no font needed. | Light versions on `surface`, white versions on `petrol` only. |
| `icons/` | UI icon set: 24 grid, 1.8 stroke, `currentColor`. Navigation: start, trainingsplan, leiterplanung, anwesenheit, elemente, uebungen, mitglieder, admin, feedback, verein, abmelden. Apparatus: boden, barren, stufenbarren, reck, ringe, sprung (Minitramp Open-End). | Inline in the UI so the stroke takes the text colour. |
| `app-icons/` | `favicon.svg`, `favicon.ico` and `favicon-16/32/48.png` (all from the small favicon drawing), `apple-touch-icon.png` 180, `icon-192/512.png`, `icon-maskable-192/512.png`, `play-store-512.png`, `icon-1024.png` (opaque, iOS AppIcon), `manifest-icons.json`. | Web head, PWA manifest, Play Console. |
| `android/` | Adaptive launcher icon: `drawable/ic_launcher_foreground.xml`, `drawable/ic_launcher_monochrome.xml`, `mipmap-anydpi-v26/ic_launcher(.xml, _round.xml)`, `values/ic_launcher_background.xml`, legacy `mipmap-*/ic_launcher.png`. `apps/android/.../drawable/ic_notification.xml` (alpha-only symbol for notifications) is hand-made there, not generated. | Copy into `apps/android/app/src/main/res/`. |
| `banners/` | `og-image.png` 1200×630, `social-banner.png` 1500×500, `email-header.png` 1200×240 (shown 600×120), `promo-square.png` 1080×1080, each with its HTML source. | Link previews, e-mail header, social. |
| `fonts/` | Barlow 500–800, latin subset, woff2, plus `OFL-Barlow.txt`. | Brand display face only (login panel, banners). The app UI stays on the system font. |
| `reference/` | Login, invite, phone and Android login screens as plain HTML plus PNG renders. Outdated: they still show the rings and the old palette. | Build targets for the login and invite pages. |
| `samples/` | Invented sample club logo (TV Musterdorf) used in the club-select references. Not product code. |
| `scripts/` | Python generators: `logos.py` (needs fontTools and the Barlow TTFs in `dl/`), `appicons.py` and `banners.py` (headless Chrome, no other dependency; `banners.py` also needs `out/logo` and `out/fonts`). | `python3 scripts/appicons.py <dir>`; outputs go to `<dir>/out/`, then copy into the folders above. |

Colours: `tokens.json` is the shipped token set; `node brand/scripts/tokens.mjs` regenerates `apps/web/src/tokens.css` from it (a web test fails when they differ).
