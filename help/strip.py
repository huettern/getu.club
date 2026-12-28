"""Cuts what needs JavaScript out of the built help site, then fails if any of it remains. The site is served with `script-src 'none'` (Caddyfile); Material emits the scripts and the search box anyway."""
import pathlib, re, shutil, sys

site = pathlib.Path(sys.argv[1])
# Comments go last: docs/legal opens with internal drafting notes.
CUT = [r'<script\b.*?</script>', r'<input\b[^>]*__search[^>]*>', r'<label\b[^>]*for="__search".*?</label>', r'<div class="md-search".*?</button>\s*</div>', r'<!--.*?-->']
for p in site.rglob('*.html'):
    s = p.read_text()
    for c in CUT:
        s = re.sub(c, '', s, flags=re.S)
    p.write_text(s)
shutil.rmtree(site / 'assets/javascripts')
(site / 'search.json').unlink()
left = [str(p) for p in site.rglob('*.html') if re.search(r'<script|__search|md-search', p.read_text())]
if left:
    sys.exit('help site still has script or search markup: ' + ', '.join(left))
