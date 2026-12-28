"""Cuts what needs JavaScript out of the built help site, then fails if any of it remains. The site is served with `script-src 'none'` (Caddyfile); Material emits the scripts and the search box anyway. Also fills the operator's details into the legal texts."""
import html, os, pathlib, re, shutil, sys

# Tokens in docs/legal for the operator of this instance; the repository never holds the values.
FILL = {'[Betreiber]': 'OPERATOR_NAME', '[Adresse des Betreibers]': 'OPERATOR_ADDRESS', '[E-Mail des Betreibers]': 'OPERATOR_EMAIL', '[Gerichtsstand]': 'OPERATOR_JURISDICTION'}

def fill(s, env):
    for token, var in FILL.items():
        if env.get(var):
            value = html.escape(env[var])
            if var == 'OPERATOR_EMAIL':
                value = f'<!--email_off-->{value}<!--/email_off-->'  # Cloudflare would replace the address, and `script-src 'none'` blocks the script that restores it.
            s = s.replace(token, value)
    return s

assert fill('[Betreiber] [Gerichtsstand]', {'OPERATOR_NAME': 'A & B', 'OPERATOR_JURISDICTION': ''}) == 'A &amp; B [Gerichtsstand]'
assert fill('[E-Mail des Betreibers]', {'OPERATOR_EMAIL': 'a@example.ch'}) == '<!--email_off-->a@example.ch<!--/email_off-->'
assert fill('[E-Mail des Betreibers]', {}) == '[E-Mail des Betreibers]'

site = pathlib.Path(sys.argv[1])
# Comments go last: docs/legal opens with internal drafting notes.
CUT = [r'<script\b.*?</script>', r'<input\b[^>]*__search[^>]*>', r'<label\b[^>]*for="__search".*?</label>', r'<div class="md-search".*?</button>\s*</div>', r'<!--.*?-->']
for p in site.rglob('*.html'):
    s = p.read_text()
    for c in CUT:
        s = re.sub(c, '', s, flags=re.S)
    p.write_text(fill(s, os.environ))
shutil.rmtree(site / 'assets/javascripts')
(site / 'search.json').unlink()
left = [str(p) for p in site.rglob('*.html') if re.search(r'<script|__search|md-search', p.read_text())]
if left:
    sys.exit('help site still has script or search markup: ' + ', '.join(left))
