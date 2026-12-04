import os, sys, subprocess
from PIL import Image
B = sys.argv[1]; O = f'{B}/out/app-icons'; A = f'{B}/out/android'
for d in (O, f'{A}/drawable', f'{A}/mipmap-anydpi-v26', f'{A}/values'): os.makedirs(d, exist_ok=True)
PET, CHALK = '#0f6466', '#f6f4ef'
def rings(c, w=6.5):
    return (f'<path d="M29 15V44M67 15V44" stroke="{c}" stroke-width="5" stroke-linecap="round"/>'
            f'<circle cx="29" cy="60" r="13" fill="none" stroke="{c}" stroke-width="{w}"/><circle cx="67" cy="60" r="13" fill="none" stroke="{c}" stroke-width="{w}"/>')
def w(path, s): open(path, 'w').write(s)
def png(svgp, size, out): subprocess.run(['rsvg-convert', '-w', str(size), '-h', str(size), svgp, '-o', out], check=True)
S = lambda body, vb=96: f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {vb} {vb}">{body}</svg>\n'
# favicon: rounded symbol; 16px gets its own heavier drawing
w(f'{O}/favicon.svg', S(f'<rect width="96" height="96" rx="22" fill="{PET}"/>' + rings(CHALK)))
w(f'{O}/favicon-16.svg', S(f'<rect width="16" height="16" rx="3.5" fill="{PET}"/><path d="M4.5 2.5V7M11.5 2.5V7" stroke="{CHALK}" stroke-width="1.5" stroke-linecap="round"/><circle cx="4.5" cy="10.4" r="2.5" fill="none" stroke="{CHALK}" stroke-width="1.5"/><circle cx="11.5" cy="10.4" r="2.5" fill="none" stroke="{CHALK}" stroke-width="1.5"/>', 16))
png(f'{O}/favicon-16.svg', 16, f'{O}/favicon-16.png'); png(f'{O}/favicon.svg', 32, f'{O}/favicon-32.png'); png(f'{O}/favicon.svg', 48, f'{O}/favicon-48.png')
Image.open(f'{O}/favicon-48.png').save(f'{O}/favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)], append_images=[Image.open(f'{O}/favicon-16.png'), Image.open(f'{O}/favicon-32.png')])
# full-bleed square, rings centred (bbox centre y=44 -> 48)
full = lambda k: S(f'<rect width="96" height="96" fill="{PET}"/><g transform="translate(48 48) scale({k}) translate(-48 -44.5)">{rings(CHALK)}</g>')
w(f'{O}/icon-full.svg', full(0.86)); w(f'{O}/icon-maskable.svg', full(0.66))
png(f'{O}/icon-full.svg', 180, f'{O}/apple-touch-icon.png')
png(f'{O}/favicon.svg', 192, f'{O}/icon-192.png'); png(f'{O}/favicon.svg', 512, f'{O}/icon-512.png')
png(f'{O}/icon-maskable.svg', 512, f'{O}/icon-maskable-512.png'); png(f'{O}/icon-maskable.svg', 192, f'{O}/icon-maskable-192.png')
png(f'{O}/icon-full.svg', 512, f'{O}/play-store-512.png')
# Android adaptive icon (108dp, safe zone 66dp)
def circ(cx, cy, r): return f'M{cx - r},{cy} a{r},{r} 0 1,0 {2 * r},0 a{r},{r} 0 1,0 {-2 * r},0'
def vec(color):
    return f'''<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">
    <group android:translateX="54" android:translateY="54" android:scaleX="0.66" android:scaleY="0.66">
        <group android:translateX="-48" android:translateY="-44.5">
            <path android:pathData="M29,15 L29,44 M67,15 L67,44" android:strokeColor="{color}" android:strokeWidth="5" android:strokeLineCap="round"/>
            <path android:pathData="{circ(29, 60, 13)} {circ(67, 60, 13)}" android:strokeColor="{color}" android:strokeWidth="6.5"/>
        </group>
    </group>
</vector>
'''
w(f'{A}/drawable/ic_launcher_foreground.xml', vec('#FFF6F4EF'))
w(f'{A}/drawable/ic_launcher_monochrome.xml', vec('#FF000000'))
w(f'{A}/values/ic_launcher_background.xml', '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0F6466</color>\n</resources>\n')
ad = '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/ic_launcher_background"/>\n    <foreground android:drawable="@drawable/ic_launcher_foreground"/>\n    <monochrome android:drawable="@drawable/ic_launcher_monochrome"/>\n</adaptive-icon>\n'
w(f'{A}/mipmap-anydpi-v26/ic_launcher.xml', ad); w(f'{A}/mipmap-anydpi-v26/ic_launcher_round.xml', ad)
for name, px in [('mdpi', 48), ('hdpi', 72), ('xhdpi', 96), ('xxhdpi', 144), ('xxxhdpi', 192)]:
    os.makedirs(f'{A}/mipmap-{name}', exist_ok=True); png(f'{O}/favicon.svg', px, f'{A}/mipmap-{name}/ic_launcher.png')
w(f'{O}/manifest-icons.json', '''[
  {"src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any"},
  {"src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any"},
  {"src": "/icons/icon-maskable-192.png", "sizes": "192x192", "type": "image/png", "purpose": "maskable"},
  {"src": "/icons/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"}
]
''')
print('ok')
