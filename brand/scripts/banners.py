import sys, re, asyncio
from playwright.async_api import async_playwright
B = sys.argv[1]; O = f'{B}/out/banners'
lock_w = open(f'{B}/out/logo/getu-club-lockup-white.svg').read()
lock = open(f'{B}/out/logo/getu-club-lockup.svg').read()
FONT = ''.join(f"@font-face{{font-family:Barlow;font-weight:{w};src:url(../fonts/barlow-latin-{w}-normal.woff2) format('woff2')}}" for w in (500, 600, 700, 800))
BASE = FONT + "*{box-sizing:border-box}body{margin:0}.f{font-family:Barlow,system-ui,sans-serif}.lock svg{display:block;height:100%;width:auto}"
def strip(h, labels=('BA','RE','BO','RI','SP'), on='rgba(246,244,239,.10)', line='rgba(246,244,239,.28)', ink='#f6f4ef'):
    return f'<div class="f" style="display:flex;height:{h}px;border:2px solid {line};border-radius:{h*0.22:.0f}px;overflow:hidden">' + ''.join(
        f'<span style="width:{h*1.25:.0f}px;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:{h*0.38:.0f}px;letter-spacing:.04em;color:{ink};background:{on if i%2==0 else "transparent"};{"border-left:2px solid "+line if i else ""}">{t}</span>' for i, t in enumerate(labels)) + '</div>'
def rings_bg(size, color, sw):
    return f'<svg viewBox="0 0 96 96" width="{size}" height="{size}" aria-hidden="true" style="display:block"><path d="M29 0V44M67 0V44" stroke="{color}" stroke-width="{sw*0.75}" stroke-linecap="round"/><circle cx="29" cy="60" r="13" fill="none" stroke="{color}" stroke-width="{sw}"/><circle cx="67" cy="60" r="13" fill="none" stroke="{color}" stroke-width="{sw}"/></svg>'
PAGES = {
'og-image.png': (1200, 630, f'''<div style="position:relative;width:1200px;height:630px;background:#0f6466;overflow:hidden">
<div style="position:absolute;right:-40px;top:-60px">{rings_bg(620,'#1b7a7c',4.2)}</div>
<div style="position:absolute;left:80px;top:72px;height:84px" class="lock">{lock_w}</div>
<h1 class="f" style="position:absolute;left:80px;top:220px;width:600px;margin:0;font-weight:700;font-size:62px;line-height:68px;color:#f6f4ef">Der Trainingsalltag deines Turnvereins an einem Ort.</h1>
<div style="position:absolute;left:80px;bottom:72px">{strip(56)}</div>
<p class="f" style="position:absolute;right:80px;bottom:82px;margin:0;font-weight:600;font-size:28px;color:#8fd3cf">getu.club</p>
</div>'''),
'social-banner.png': (1500, 500, f'''<div style="position:relative;width:1500px;height:500px;background:#0f6466;overflow:hidden">
<div style="position:absolute;right:120px;top:-80px">{rings_bg(560,'#1b7a7c',4.2)}</div>
<div style="position:absolute;left:96px;top:96px;height:88px" class="lock">{lock_w}</div>
<p class="f" style="position:absolute;left:96px;top:228px;width:760px;margin:0;font-weight:600;font-size:40px;line-height:46px;color:#f6f4ef">Trainingsplan, Leiterplanung, Anwesenheit und Elemente für Geräteturnen-Vereine.</p>
<div style="position:absolute;left:96px;bottom:72px">{strip(48)}</div>
</div>'''),
'email-header.png': (1200, 240, f'''<div style="position:relative;width:1200px;height:240px;background:#f6f4ef;overflow:hidden;border-bottom:12px solid #0f6466">
<div style="position:absolute;left:64px;top:64px;height:100px" class="lock">{lock}</div>
<div style="position:absolute;right:64px;top:76px">{strip(64, on='rgba(15,100,102,.08)', line='rgba(15,100,102,.35)', ink='#0f6466')}</div>
</div>'''),
'promo-square.png': (1080, 1080, f'''<div style="position:relative;width:1080px;height:1080px;background:#0f6466;overflow:hidden">
<div style="position:absolute;right:-300px;top:-200px">{rings_bg(760,'#1b7a7c',4)}</div>
<div style="position:absolute;left:88px;top:96px;height:96px" class="lock">{lock_w}</div>
<h1 class="f" style="position:absolute;left:88px;top:330px;width:820px;margin:0;font-weight:800;font-size:104px;line-height:104px;color:#f6f4ef">Für deinen Verein.</h1>
<ul class="f" style="position:absolute;left:88px;top:600px;margin:0;padding:0;list-style:none;font-weight:600;font-size:40px;line-height:64px;color:#f6f4ef">
<li><span style="color:#8fd3cf">—</span> Trainingsplan und Leiterplanung</li><li><span style="color:#8fd3cf">—</span> Anwesenheit in der Halle</li><li><span style="color:#8fd3cf">—</span> Elemente und Übungen</li></ul>
<div style="position:absolute;left:88px;bottom:96px">{strip(64)}</div>
<p class="f" style="position:absolute;right:88px;bottom:108px;margin:0;font-weight:700;font-size:36px;color:#8fd3cf">getu.club</p>
</div>'''),
}
async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(); 
        for name, (w, h, body) in PAGES.items():
            html = f'{O}/{name[:-4]}.html'
            open(html, 'w').write(f'<!doctype html><html lang="de"><head><meta charset="utf-8"><style>{BASE}</style></head><body>{body}</body></html>')
            pg = await br.new_page(viewport={'width': w, 'height': h}, device_scale_factor=1)
            await pg.goto('file://' + html); await pg.evaluate('document.fonts.ready'); await pg.wait_for_timeout(200)
            await pg.screenshot(path=f'{O}/{name}')
        await br.close()
asyncio.run(main()); print('ok')
