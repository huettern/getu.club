import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from text2path import text_path
B = sys.argv[1]; F = f'{B}/dl/Barlow-Bold.ttf'
PET, INK, CHALK, SAND, SAND_DK = '#0d5557', '#22201c', '#f2ede3', '#e6cf9a', '#85621a'
os.makedirs(f'{B}/out/logo', exist_ok=True)

def lanes(c, ball, lane2='opacity=".6"'):
    # «Bahnen als Barren» in a 96 box: two lanes ending in two bars, a ball on the near lane
    return (f'<path d="M18 60a22 22 0 0 1 22-22H78" fill="none" stroke="{c}" stroke-width="6" stroke-linecap="round"/>'
            f'<path d="M30 60a12 12 0 0 1 12-12H78" fill="none" stroke="{c}" stroke-width="6" stroke-linecap="round" {lane2}/>'
            f'<path d="M70 38V78M60 48V78" stroke="{c}" stroke-width="5" stroke-linecap="round"/>'
            f'<circle cx="30" cy="74" r="7" fill="{ball}"/>')

def symbol(bg, fg, ball, rx=22):
    return f'<rect width="96" height="96" rx="{rx}" fill="{bg}"/>' + lanes(fg, ball)

def svg(w, h, body, title):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.0f} {h:.0f}" role="img" aria-label="{title}"><title>{title}</title>{body}</svg>\n'

def save(name, s): open(f'{B}/out/logo/{name}', 'w').write(s)

save('getu-club-symbol.svg', svg(96, 96, symbol(PET, CHALK, SAND), 'GeTu.club'))
save('getu-club-symbol-dark.svg', svg(96, 96, symbol(CHALK, PET, SAND_DK), 'GeTu.club'))
save('getu-club-symbol-mono.svg', svg(72, 56, lanes('#000000', '#000000', lane2=''), 'GeTu.club').replace('viewBox="0 0 72 56"', 'viewBox="12 28 72 56"'))

def wordmark(size, x, base, c1, c2):
    d1, w1, cap = text_path(F, 'GeTu', size, x, base)
    d2, w2, _ = text_path(F, '.club', size, x + w1, base)
    return f'<path d="{d1}" fill="{c1}"/><path d="{d2}" fill="{c2}"/>', w1 + w2, cap

# wordmark alone
for name, c1, c2 in [('getu-club-wordmark.svg', INK, PET), ('getu-club-wordmark-white.svg', CHALK, SAND)]:
    body, w, cap = wordmark(100, 0, 100, c1, c2)
    save(name, svg(w + 2, 128, f'<g transform="translate(1 0)">{body}</g>', 'GeTu.club'))

# horizontal lockup: symbol scaled to 128 + gap 22/96 of it (29) + wordmark; layout matches the approved export in design/04-logo
K = 128 / 96
for name, sym, c1, c2 in [('getu-club-lockup.svg', symbol(PET, CHALK, SAND), INK, PET), ('getu-club-lockup-white.svg', symbol(CHALK, PET, SAND_DK), CHALK, SAND)]:
    body, w, cap = wordmark(80, 0, 0, c1, c2)
    body, w, cap = wordmark(80, 1, 64 + cap / 2, c1, c2)
    save(name, svg(157 + w + 2, 128, f'<g transform="scale({K})">{sym}</g><g transform="translate(157 0)">{body}</g>', 'GeTu.club'))

# stacked lockup
body, w, cap = wordmark(56, 0, 0, INK, PET)
W = max(w, 128) + 8; ox = (W - w) / 2
body, w, cap = wordmark(56, ox, 128 + 24 + cap, INK, PET)
save('getu-club-lockup-stacked.svg', svg(W, 128 + 24 + cap + 16, f'<g transform="translate({(W-128)/2:.1f} 0) scale({K})">{symbol(PET, CHALK, SAND)}</g>' + body, 'GeTu.club'))
print('ok')
