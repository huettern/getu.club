# GeTu.club brand files

Source of truth for the GeTu.club look in code. The full brand book lives in the GeTu.club design system (planning side); this folder holds the files the apps use. Decided 2026-11-25: logo direction **A, Ringe** (two gymnastics rings on their straps).

| Folder | What | Use |
| --- | --- | --- |
| `logo/` | Symbol (`-symbol`, `-symbol-dark`, `-symbol-mono`), wordmark (`-wordmark`, `-wordmark-white`), lockups (`-lockup`, `-lockup-white`, `-lockup-stacked`). SVG, wordmark outlined, no font needed. | Light versions on `surface`, white versions on `petrol` only. |
| `icons/` | UI icon set: 24 grid, 1.8 stroke, `currentColor`. Navigation: start, trainingsplan, leiterplanung, anwesenheit, elemente, uebungen, mitglieder, admin, feedback, verein, abmelden. Apparatus: boden, barren, stufenbarren, reck, ringe, sprung (Minitramp Open-End). | Inline in the UI so the stroke takes the text colour. |
| `app-icons/` | `favicon.svg`, `favicon.ico` (16/32/48, 16 drawn separately), `apple-touch-icon.png` 180, `icon-192/512.png`, `icon-maskable-192/512.png`, `play-store-512.png`, `manifest-icons.json`. | Web head, PWA manifest, Play Console. |
| `android/` | Adaptive launcher icon: `drawable/ic_launcher_foreground.xml`, `drawable/ic_launcher_monochrome.xml`, `mipmap-anydpi-v26/ic_launcher(.xml, _round.xml)`, `values/ic_launcher_background.xml`, legacy `mipmap-*/ic_launcher.png`. | Copy into `apps/android/app/src/main/res/`. |
| `banners/` | `og-image.png` 1200×630, `social-banner.png` 1500×500, `email-header.png` 1200×240 (shown 600×120), `promo-square.png` 1080×1080, each with its HTML source. | Link previews, e-mail header, social. |
| `fonts/` | Barlow 500–800, latin subset, woff2, plus `OFL-Barlow.txt`. | Brand display face only (login panel, banners). The app UI stays on the system font. |
| `reference/` | Login, invite, phone and Android login screens as plain HTML plus PNG renders. | Build targets for the login and invite pages. |
| `samples/` | Invented sample club logo (TV Musterdorf) used in the club-select references. Not product code. |
| `scripts/` | Python generators (fontTools, rsvg-convert, Playwright) that produced all of the above. | Re-run to regenerate; `python3 scripts/logos.py <brand-root-with-dl-and-out>` etc. The scripts expect the Barlow TTFs in `dl/`; outputs went to `out/`. |

Colours (tokens): `petrol` #0f6466 brand and primary action · `ink` #1c2422 · `surface` #f6f4ef · `petrol-soft` #d9ecea · `petrol-light` #8fd3cf (on petrol only, 24px+) · `petrol-line` #1b7a7c (decorative rings on petrol, never text) · training accents `slate` #3d4a5c / #e3e7ec and `plum` #7a3b69 / #f1e1ec.
