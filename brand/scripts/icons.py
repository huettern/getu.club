import os, sys
B = sys.argv[1]; os.makedirs(f'{B}/out/icons', exist_ok=True)
I = {
 # navigation
 'start': '<path d="M4 11l8-7 8 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5h4v5"/>',
 'trainingsplan': '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/><path d="M8 14h3M13 14h3M8 17h3"/>',
 'leiterplanung': '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.5 2.7-6 6-6 1.4 0 2.7.5 3.7 1.3"/><path d="M18 13v7M14.5 16.5h7"/>',
 'anwesenheit': '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/>',
 'elemente': '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
 'uebungen': '<path d="M10 6h10M10 12h10M10 18h10"/><path d="M4 5l1.5-1V8M3.8 14.2a1.5 1.5 0 1 1 2.4 1.2L4 18h2.5"/>',
 'mitglieder': '<circle cx="8" cy="9" r="3"/><circle cx="17" cy="10" r="2.5"/><path d="M2.5 19c0-3 2.4-5 5.5-5s5.5 2 5.5 5M15 15c3 0 5.5 1.6 5.5 4"/>',
 'admin': '<path d="M4 6h9M17 6h3M4 12h2M10 12h10M4 18h7M15 18h5"/><circle cx="15" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="13" cy="18" r="2"/>',
 'feedback': '<path d="M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8l-4 3v-3H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/><path d="M8 9.5h8M8 12.5h5"/>',
 'verein': '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
 'abmelden': '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M10 8l-4 4 4 4M6 12h9"/>',
 # disciplines
 'boden': '<path d="M3 19l4-5h14l-4 5z"/><path d="M8 11a4.5 4.5 0 0 1 8 0"/><circle cx="17.5" cy="7" r="1.2"/>',
 'barren': '<path d="M2 20h20"/><path d="M3 10h14M7 7h14"/><path d="M5 10v10M15 10v10M9 7v3M19 7v13"/>',
 'stufenbarren': '<path d="M2 20h20"/><path d="M3 13h11M9 5h12"/><path d="M5 13v7M12 13v7M11 5v8M19 5v15"/>',
 'reck': '<path d="M4 5h16"/><path d="M6 5v15M18 5v15M3.5 20h5M15.5 20h5"/>',
 'ringe': '<path d="M7.5 3v8M16.5 3v8"/><circle cx="7.5" cy="15" r="3.5"/><circle cx="16.5" cy="15" r="3.5"/>',
 'sprung': '<path d="M3 16l18-7" stroke-width="2.4"/><path d="M6 14.9V20M17 10.6V20M4.5 20h3M15.5 20h3"/><path d="M6 17.5l11-4.3"/>',
}
os.makedirs(f'{B}/out/icons', exist_ok=True)
for n, b in I.items():
    open(f'{B}/out/icons/{n}.svg', 'w').write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{b}</svg>\n')
# preview sheet
cells = ''.join(f'<g transform="translate({20+(i%6)*120} {20+(i//6)*110})"><g transform="scale(2.5)" stroke="#1c2422" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{b}</g><text x="30" y="82" font-family="sans-serif" font-size="13" text-anchor="middle" fill="#5b6663">{n}</text></g>' for i, (n, b) in enumerate(I.items()))
open(f'{B}/prev/_icons.svg', 'w').write(f'<svg xmlns="http://www.w3.org/2000/svg" width="740" height="{40+((len(I)+5)//6)*110}"><rect width="100%" height="100%" fill="#f6f4ef"/>{cells}</svg>')
print(len(I))
