/** Parses the block-style YAML that `redocly join` writes (maps, lists, quoted and folded scalars); not a general YAML parser. */
export function parseBundle(text: string): any {
  const lines = text.split("\n").filter((l) => l.trim() && !l.trim().startsWith("#")).map((l) => ({ ind: l.length - l.trimStart().length, t: l.trim() }));
  let i = 0;
  const scalar = (v: string): unknown => {
    if (v === "{}") return {};
    if (v === "[]") return [];
    if (/^'.*'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'");
    if (/^".*"$/.test(v)) return JSON.parse(v);
    return v;
  };
  const block = (ind: number): unknown => {
    if (lines[i].t.startsWith("- ")) {
      const out: unknown[] = [];
      while (i < lines.length && lines[i].ind === ind && lines[i].t.startsWith("- ")) {
        const rest = lines[i].t.slice(2);
        if (/^[\w$'"-][^:]*:( |$)/.test(rest) && !/^'.*'$/.test(rest)) { lines[i] = { ind: ind + 2, t: rest }; out.push(block(ind + 2)); } // "- key: v" starts a map
        else { out.push(scalar(rest)); i++; }
      }
      return out;
    }
    const out: Record<string, unknown> = {};
    while (i < lines.length && lines[i].ind === ind && !lines[i].t.startsWith("- ")) {
      const m = lines[i].t.match(/^('[^']*'|"[^"]*"|[^:]+):(?: (.*))?$/)!;
      const key = String(scalar(m[1])), v = m[2] ?? "";
      i++;
      if (/^[>|][-+]?$/.test(v)) { while (i < lines.length && lines[i].ind > ind) i++; out[key] = ""; }
      else if (v === "") out[key] = i < lines.length && (lines[i].ind > ind || (lines[i].ind === ind && lines[i].t.startsWith("- "))) ? block(lines[i].ind) : null;
      else out[key] = scalar(v);
    }
    return out;
  };
  return block(0);
}
