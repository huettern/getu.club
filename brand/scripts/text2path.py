"""Set a string in a TTF as one SVG path, with GPOS pair kerning. Returns (d, width, ascent)."""
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

_cache = {}
def font(p):
    if p not in _cache:
        _cache[p] = TTFont(p)
    return _cache[p]

def kern(f, a, b):
    if 'GPOS' not in f: return 0
    for lk in f['GPOS'].table.LookupList.Lookup:
        if lk.LookupType not in (2, 9): continue
        for st in lk.SubTable:
            if lk.LookupType == 9: st = st.ExtSubTable
            if st.LookupType != 2 or a not in st.Coverage.glyphs: continue
            if st.Format == 1:
                ps = st.PairSet[st.Coverage.glyphs.index(a)]
                for r in ps.PairValueRecord:
                    if r.SecondGlyph == b:
                        return getattr(r.Value1, 'XAdvance', 0) or 0
            else:
                c1 = st.ClassDef1.classDefs.get(a, 0); c2 = st.ClassDef2.classDefs.get(b, 0)
                v = st.Class1Record[c1].Class2Record[c2].Value1
                x = getattr(v, 'XAdvance', 0) if v else 0
                if x: return x
    return 0

def text_path(path, s, size, x=0, y=0, track=0):
    f = font(path); upm = f['head'].unitsPerEm; cmap = f.getBestCmap(); gs = f.getGlyphSet(); hm = f['hmtx']
    sc = size / upm; pen = SVGPathPen(gs); cx = 0; names = [cmap[ord(ch)] for ch in s]
    for i, g in enumerate(names):
        gs[g].draw(TransformPen(pen, (sc, 0, 0, -sc, x + cx * sc, y)))
        cx += hm[g][0] + track * upm / 1000
        if i + 1 < len(names): cx += kern(f, g, names[i + 1])
    return pen.getCommands(), cx * sc, f['OS/2'].sCapHeight * sc
