import sys, os, subprocess
CHROME = os.environ.get('CHROME', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
B = sys.argv[1]; O = f'{B}/out/banners'
lock_w = open(f'{B}/out/logo/getu-club-lockup-white.svg').read()
lock = open(f'{B}/out/logo/getu-club-lockup.svg').read()
FONT = ''.join(f"@font-face{{font-family:Barlow;font-weight:{w};src:url(../fonts/barlow-latin-{w}-normal.woff2) format('woff2')}}" for w in (500, 600, 700, 800))
BASE = FONT + "*{box-sizing:border-box}body{margin:0}.f{font-family:Barlow,system-ui,sans-serif}.lock svg{display:block;height:100%;width:auto}"
def strip(h, labels=('BA','RE','BO','RI','SP'), on='rgba(242,237,227,.10)', line='rgba(242,237,227,.28)', ink='#f2ede3'):
    return f'<div class="f" style="display:flex;height:{h}px;border:2px solid {line};border-radius:{h*0.22:.0f}px;overflow:hidden">' + ''.join(
        f'<span style="width:{h*1.25:.0f}px;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:{h*0.38:.0f}px;letter-spacing:.04em;color:{ink};background:{on if i%2==0 else "transparent"};{"border-left:2px solid "+line if i else ""}">{t}</span>' for i, t in enumerate(labels)) + '</div>'
def lanes_bg(size, color, sw):
    # lanes and bars of the symbol, drawn large and tile-less; sw = stroke width in the 96 grid
    return f'<svg viewBox="12 28 72 56" width="{size}" height="{size*56/72:.0f}" aria-hidden="true" style="display:block;overflow:visible"><g fill="none" stroke="{color}" stroke-width="{sw}" stroke-linecap="round"><path d="M18 60a22 22 0 0 1 22-22H78M30 60a12 12 0 0 1 12-12H78"/><path d="M70 38V78M60 48V78"/></g></svg>'
PAGES = {
'og-image.png': (1200, 630, f'''<div style="position:relative;width:1200px;height:630px;background:#0d5557;overflow:hidden">
<div style="position:absolute;right:-150px;top:-30px">{lanes_bg(860,'#16696b',5)}</div>
<div style="position:absolute;left:80px;top:72px;height:84px" class="lock">{lock_w}</div>
<h1 class="f" style="position:absolute;left:80px;top:220px;width:600px;margin:0;font-weight:700;font-size:62px;line-height:68px;color:#f2ede3">Der Trainingsalltag deines Turnvereins an einem Ort.</h1>
<div style="position:absolute;left:80px;bottom:72px">{strip(56)}</div>
<p class="f" style="position:absolute;right:80px;bottom:82px;margin:0;font-weight:600;font-size:28px;color:#e6cf9a">getu.club</p>
</div>'''),
'social-banner.png': (1500, 500, f'''<div style="position:relative;width:1500px;height:500px;background:#0d5557;overflow:hidden">
<div style="position:absolute;right:-120px;top:-40px">{lanes_bg(700,'#16696b',5)}</div>
<div style="position:absolute;left:96px;top:96px;height:88px" class="lock">{lock_w}</div>
<p class="f" style="position:absolute;left:96px;top:228px;width:760px;margin:0;font-weight:600;font-size:40px;line-height:46px;color:#f2ede3">Trainingsplan, Leiterplanung, Anwesenheit und Elemente für Geräteturnen-Vereine.</p>
<div style="position:absolute;left:96px;bottom:72px">{strip(48)}</div>
</div>'''),
'email-header.png': (1200, 240, f'''<div style="position:relative;width:1200px;height:240px;background:#f2ede3;overflow:hidden;border-bottom:12px solid #0d5557">
<div style="position:absolute;left:64px;top:64px;height:100px" class="lock">{lock}</div>
<div style="position:absolute;right:64px;top:76px">{strip(64, on='rgba(13,85,87,.08)', line='rgba(13,85,87,.35)', ink='#0d5557')}</div>
</div>'''),
'promo-square.png': (1080, 1080, f'''<div style="position:relative;width:1080px;height:1080px;background:#0d5557;overflow:hidden">
<div style="position:absolute;right:-330px;top:-120px">{lanes_bg(1100,'#16696b',5)}</div>
<div style="position:absolute;left:88px;top:96px;height:96px" class="lock">{lock_w}</div>
<h1 class="f" style="position:absolute;left:88px;top:330px;width:820px;margin:0;font-weight:800;font-size:104px;line-height:104px;color:#f2ede3">Für deinen Verein.</h1>
<ul class="f" style="position:absolute;left:88px;top:600px;margin:0;padding:0;list-style:none;font-weight:600;font-size:40px;line-height:64px;color:#f2ede3">
<li><span style="color:#e6cf9a">—</span> Trainingsplan und Leiterplanung</li><li><span style="color:#e6cf9a">—</span> Anwesenheit in der Halle</li><li><span style="color:#e6cf9a">—</span> Elemente und Übungen</li></ul>
<div style="position:absolute;left:88px;bottom:96px">{strip(64)}</div>
<p class="f" style="position:absolute;right:88px;bottom:108px;margin:0;font-weight:700;font-size:36px;color:#e6cf9a">getu.club</p>
</div>'''),
}
for name, (w, h, body) in PAGES.items():
    html = f'{O}/{name[:-4]}.html'
    os.makedirs(O, exist_ok=True)
    open(html, 'w').write(f'<!doctype html><html lang="de"><head><meta charset="utf-8"><style>{BASE}</style></head><body>{body}</body></html>')
    subprocess.run([CHROME, '--headless', '--disable-gpu', '--hide-scrollbars', f'--window-size={w},{h}', f'--screenshot={O}/{name}', 'file://' + html], check=True, capture_output=True)
print('ok')
