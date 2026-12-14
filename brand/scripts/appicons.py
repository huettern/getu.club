import os, sys, struct, subprocess, tempfile
B = sys.argv[1]; O = f'{B}/out/app-icons'; A = f'{B}/out/android'
CHROME = os.environ.get('CHROME', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
for d in (O, f'{A}/drawable', f'{A}/mipmap-anydpi-v26', f'{A}/values'): os.makedirs(d, exist_ok=True)
PET, CHALK, SAND = '#0d5557', '#f2ede3', '#e6cf9a'
def w(path, s): open(path, 'w').write(s)
def png(svgp, size, out):
    # headless Chrome keeps the SVG's alpha; no rsvg-convert or PIL needed
    with tempfile.TemporaryDirectory() as t:
        h = f'{t}/p.html'; w(h, f'<!doctype html><body style="margin:0"><img src="file://{os.path.abspath(svgp)}" width="{size}" height="{size}" style="display:block">')
        subprocess.run([CHROME, '--headless', '--disable-gpu', '--hide-scrollbars', '--default-background-color=00000000', f'--window-size={size},{size}', f'--screenshot={out}', h], check=True, capture_output=True)
S = lambda body, vb=96: f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {vb} {vb}">{body}</svg>\n'
# «Bahnen als Barren», 96 grid, tile-less
def lanes(c, ball):
    return (f'<path d="M18 60a22 22 0 0 1 22-22H78" fill="none" stroke="{c}" stroke-width="6" stroke-linecap="round"/>'
            f'<path d="M30 60a12 12 0 0 1 12-12H78" fill="none" stroke="{c}" stroke-width="6" stroke-linecap="round" opacity=".6"/>'
            f'<path d="M70 38V78M60 48V78" stroke="{c}" stroke-width="5" stroke-linecap="round"/><circle cx="30" cy="74" r="7" fill="{ball}"/>')
# favicon only: the small-size drawing (24 grid, heavier strokes) for 16 to 48; the app icon is the full symbol
SYM = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'logo', 'getu-club-symbol.svg')
FAV = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" role="img" aria-label="GeTu.club"><title>GeTu.club</title><rect width="24" height="24" rx="5" fill="{PET}"/><path d="M4 15a6 6 0 0 1 6-6H20M17 9V20" fill="none" stroke="{CHALK}" stroke-width="2.4" stroke-linecap="round"/><circle cx="8" cy="18.5" r="2.4" fill="{SAND}"/></svg>\n'
w(f'{O}/favicon.svg', FAV)
for n in (16, 32, 48): png(f'{O}/favicon.svg', n, f'{O}/favicon-{n}.png')
# ICO with PNG entries (16 32 48)
ims = [open(f'{O}/favicon-{n}.png', 'rb').read() for n in (16, 32, 48)]
off = 6 + 16 * len(ims); ico = struct.pack('<HHH', 0, 1, len(ims)); data = b''
for n, im in zip((16, 32, 48), ims):
    ico += struct.pack('<BBBBHHII', n, n, 0, 0, 1, 32, len(im), off + len(data)); data += im
open(f'{O}/favicon.ico', 'wb').write(ico + data)
# full-bleed square, symbol centred (content bbox centre 48,58)
full = lambda k: S(f'<rect width="96" height="96" fill="{PET}"/><g transform="translate(48 48) scale({k}) translate(-48 -58)">{lanes(CHALK, SAND)}</g>')
w(f'{O}/icon-full.svg', full(1.0)); w(f'{O}/icon-maskable.svg', full(0.8))
png(f'{O}/icon-full.svg', 180, f'{O}/apple-touch-icon.png')
png(SYM, 192, f'{O}/icon-192.png'); png(SYM, 512, f'{O}/icon-512.png')
png(f'{O}/icon-maskable.svg', 512, f'{O}/icon-maskable-512.png'); png(f'{O}/icon-maskable.svg', 192, f'{O}/icon-maskable-192.png')
png(f'{O}/icon-full.svg', 512, f'{O}/play-store-512.png')
# iOS AppIcon: opaque 1024, flattened by a JPEG round-trip (sips) so the PNG has no alpha
png(f'{O}/icon-full.svg', 1024, f'{O}/icon-1024.png')
subprocess.run(['sips', '-s', 'format', 'jpeg', f'{O}/icon-1024.png', '--out', f'{O}/icon-1024.jpg'], check=True, capture_output=True)
subprocess.run(['sips', '-s', 'format', 'png', f'{O}/icon-1024.jpg', '--out', f'{O}/icon-1024.png'], check=True, capture_output=True)
os.remove(f'{O}/icon-1024.jpg')
# Android adaptive icon (108dp, safe zone 66dp: content diagonal 80 x 0.75 = 60)
def vec(color, ball, lane2):
    return f'''<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">
    <group android:translateX="54" android:translateY="54" android:scaleX="0.75" android:scaleY="0.75">
        <group android:translateX="-48" android:translateY="-58">
            <path android:pathData="M18,60 a22,22 0 0,1 22,-22 H78" android:strokeColor="{color}" android:strokeWidth="6" android:strokeLineCap="round"/>
            <path android:pathData="M30,60 a12,12 0 0,1 12,-12 H78" android:strokeColor="{color}" android:strokeAlpha="{lane2}" android:strokeWidth="6" android:strokeLineCap="round"/>
            <path android:pathData="M70,38 V78 M60,48 V78" android:strokeColor="{color}" android:strokeWidth="5" android:strokeLineCap="round"/>
            <path android:pathData="M23,74 a7,7 0 1,0 14,0 a7,7 0 1,0 -14,0" android:fillColor="{ball}"/>
        </group>
    </group>
</vector>
'''
w(f'{A}/drawable/ic_launcher_foreground.xml', vec('#FFF2EDE3', '#FFE6CF9A', '0.6'))
w(f'{A}/drawable/ic_launcher_monochrome.xml', vec('#FF000000', '#FF000000', '1'))
w(f'{A}/values/ic_launcher_background.xml', '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0D5557</color>\n</resources>\n')
ad = '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/ic_launcher_background"/>\n    <foreground android:drawable="@drawable/ic_launcher_foreground"/>\n    <monochrome android:drawable="@drawable/ic_launcher_monochrome"/>\n</adaptive-icon>\n'
w(f'{A}/mipmap-anydpi-v26/ic_launcher.xml', ad); w(f'{A}/mipmap-anydpi-v26/ic_launcher_round.xml', ad)
for name, px in [('mdpi', 48), ('hdpi', 72), ('xhdpi', 96), ('xxhdpi', 144), ('xxxhdpi', 192)]:
    os.makedirs(f'{A}/mipmap-{name}', exist_ok=True); png(SYM, px, f'{A}/mipmap-{name}/ic_launcher.png')
w(f'{O}/manifest-icons.json', '''[
  {"src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any"},
  {"src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any"},
  {"src": "/icons/icon-maskable-192.png", "sizes": "192x192", "type": "image/png", "purpose": "maskable"},
  {"src": "/icons/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"}
]
''')
print('ok')
