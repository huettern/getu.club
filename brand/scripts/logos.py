import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from text2path import text_path
B = sys.argv[1]; F = f'{B}/dl/Barlow-Bold.ttf'
PET, INK, CHALK, DEEP = '#0f6466', '#1c2422', '#f6f4ef', '#0b4a4c'
os.makedirs(f'{B}/out/logo', exist_ok=True)

def rings(c, w=6.5, top=15):
    # two gym rings hanging from straps, in a 96 box; a clear gap between the rings
    return (f'<path d="M29 {top}V44M67 {top}V44" stroke="{c}" stroke-width="5" stroke-linecap="round"/>'
            f'<circle cx="29" cy="60" r="13" fill="none" stroke="{c}" stroke-width="{w}"/>'
            f'<circle cx="67" cy="60" r="13" fill="none" stroke="{c}" stroke-width="{w}"/>')

def symbol(bg, fg, rx=22):
    return f'<rect width="96" height="96" rx="{rx}" fill="{bg}"/>' + rings(fg)

def svg(w, h, body, title):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.0f} {h:.0f}" role="img" aria-label="{title}"><title>{title}</title>{body}</svg>\n'

def save(name, s): open(f'{B}/out/logo/{name}', 'w').write(s)

save('getu-club-symbol.svg', svg(96, 96, symbol(PET, CHALK), 'GeTu.club'))
save('getu-club-symbol-dark.svg', svg(96, 96, symbol(CHALK, PET), 'GeTu.club'))
save('getu-club-symbol-mono.svg', svg(96, 96, f'<g fill="none">{rings("#000")}</g>'.replace('fill="none" stroke="#000"', 'fill="none" stroke="#000"'), 'GeTu.club'))

def wordmark(size, x, base, c1, c2):
    d1, w1, cap = text_path(F, 'GeTu', size, x, base)
    d2, w2, _ = text_path(F, '.club', size, x + w1, base)
    return f'<path d="{d1}" fill="{c1}"/><path d="{d2}" fill="{c2}"/>', w1 + w2, cap

# wordmark alone
for name, c1, c2 in [('getu-club-wordmark.svg', INK, PET), ('getu-club-wordmark-white.svg', CHALK, '#8fd3cf')]:
    body, w, cap = wordmark(100, 0, 100, c1, c2)
    save(name, svg(w + 2, 128, f'<g transform="translate(1 0)">{body}</g>', 'GeTu.club'))

# horizontal lockup: symbol 96 + gap 22 + wordmark
for name, sym, c1, c2 in [('getu-club-lockup.svg', symbol(PET, CHALK), INK, PET), ('getu-club-lockup-white.svg', symbol(CHALK, PET), CHALK, '#8fd3cf')]:
    body, w, cap = wordmark(68, 118, 0, c1, c2)
    base = 48 + cap / 2
    body, w, cap = wordmark(68, 118, base, c1, c2)
    save(name, svg(118 + w + 2, 96, sym + body, 'GeTu.club'))

# stacked lockup
body, w, cap = wordmark(56, 0, 0, INK, PET)
W = max(w, 96) + 8; ox = (W - w) / 2
body, w, cap = wordmark(56, ox, 96 + 18 + cap, INK, PET)
save('getu-club-lockup-stacked.svg', svg(W, 96 + 18 + cap + 16, f'<g transform="translate({(W-96)/2:.1f} 0)">{symbol(PET, CHALK)}</g>' + body, 'GeTu.club'))
print('ok')
