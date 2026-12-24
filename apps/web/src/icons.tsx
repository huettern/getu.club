import { apparatusName, LEGEND_NOTE, RESOURCE_CODES } from './planTable'
// GeTu.club icon set, copied from brand/icons (24-pixel grid, 1.8 stroke). The inner markup is trusted, static SVG from this repo.
const PATHS = {
  abmelden: "<path d=\"M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4\"/><path d=\"M10 8l-4 4 4 4M6 12h9\"/>",
  admin: "<path d=\"M4 6h9M17 6h3M4 12h2M10 12h10M4 18h7M15 18h5\"/><circle cx=\"15\" cy=\"6\" r=\"2\"/><circle cx=\"8\" cy=\"12\" r=\"2\"/><circle cx=\"13\" cy=\"18\" r=\"2\"/>",
  anwesenheit: "<rect x=\"5\" y=\"4\" width=\"14\" height=\"17\" rx=\"2\"/><path d=\"M9 4V3h6v1\"/><path d=\"M8.5 12.5l2.5 2.5 4.5-5\"/>",
  bell: "<path d=\"M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z\"/><path d=\"M10 21h4\"/>",
  chevron: "<path d=\"M9 5l7 7-7 7\"/>",
  barren: "<path d=\"M2 20h20\"/><path d=\"M3 10h14M7 7h14\"/><path d=\"M5 10v10M15 10v10M9 7v3M19 7v13\"/>",
  bild: "<rect x=\"4\" y=\"5\" width=\"16\" height=\"14\" rx=\"2\"/><circle cx=\"9\" cy=\"10\" r=\"1.5\"/><path d=\"M4 17l5-4 4 3 3-2 4 3\"/>",
  boden: "<path d=\"M3 17.5l4-5h14l-4 5z\"/>",
  elemente: "<rect x=\"4\" y=\"4\" width=\"7\" height=\"7\" rx=\"1.5\"/><rect x=\"13\" y=\"4\" width=\"7\" height=\"7\" rx=\"1.5\"/><rect x=\"4\" y=\"13\" width=\"7\" height=\"7\" rx=\"1.5\"/><rect x=\"13\" y=\"13\" width=\"7\" height=\"7\" rx=\"1.5\"/>",
  eye: "<path d=\"M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>",
  eyeOff: "<path d=\"M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/><path d=\"M4 4l16 16\"/>",
  feedback: "<path d=\"M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8l-4 3v-3H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z\"/><path d=\"M8 9.5h8M8 12.5h5\"/>",
  leiterplanung: "<path d=\"M4 8h14M14 4l4 4-4 4\"/><path d=\"M20 16H6M10 12l-4 4 4 4\"/>",
  meine: "<rect x=\"4\" y=\"5\" width=\"16\" height=\"15\" rx=\"2\"/><path d=\"M4 10h16M8 3v4M16 3v4\"/><path d=\"M9 15l2 2 4-4\"/>",
  reck: "<path d=\"M4 5h16\"/><path d=\"M6 5v15M18 5v15M3.5 20h5M15.5 20h5\"/>",
  ringe: "<path d=\"M7.5 3v8M16.5 3v8\"/><circle cx=\"7.5\" cy=\"15\" r=\"3.5\"/><circle cx=\"16.5\" cy=\"15\" r=\"3.5\"/>",
  sprung: "<path d=\"M3 16l18-7\" stroke-width=\"2.4\"/><path d=\"M6 14.9V20M17 10.6V20M4.5 20h3M15.5 20h3\"/><path d=\"M6 17.5l11-4.3\"/>",
  start: "<path d=\"M4 11l8-7 8 7\"/><path d=\"M6 9.5V20h12V9.5\"/><path d=\"M10 20v-5h4v5\"/>",
  stufenbarren: "<path d=\"M2 20h20\"/><path d=\"M3 13h11M9 5h12\"/><path d=\"M5 13v7M12 13v7M11 5v8M19 5v15\"/>",
  trainingsplan: "<rect x=\"4\" y=\"5\" width=\"16\" height=\"15\" rx=\"2\"/><path d=\"M4 10h16M8 3v4M16 3v4\"/><path d=\"M8 14h3M13 14h3M8 17h3\"/>",
  uebungen: "<path d=\"M10 6h10M10 12h10M10 18h10\"/><path d=\"M4 5l1.5-1V8M3.8 14.2a1.5 1.5 0 1 1 2.4 1.2L4 18h2.5\"/>",
  wettkampf: "<path d=\"M3 20h18\"/><path d=\"M4 20v-6h5M9 20V8h6v12M15 16h5v4\"/>",
  verein: "<path d=\"M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z\"/><path d=\"M9 12l2 2 4-4\"/>",
}
export type IconName = keyof typeof PATHS

export const Icon = ({ name, size = 22 }: { name: IconName; size?: number }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: PATHS[name] }} />
)

/** Maps an apparatus code (ResourceCode) to its icon. */
export const APPARATUS_ICON: Record<string, IconName> = { BO: 'boden', RE: 'reck', BA: 'barren', SSB: 'stufenbarren', SR: 'ringe', SP: 'sprung' }
/** The apparatus code with its icon, and the full name as a tooltip. */
export const Apparatus = ({ code, size = 14 }: { code: string; size?: number }) => {
  const k = Object.keys(APPARATUS_ICON).find((x) => x.toUpperCase() === code.toUpperCase())
  return <span className="app" title={apparatusName(code)}>{k && <Icon name={APPARATUS_ICON[k]} size={size} />}{code.toUpperCase()}</span>
}
/** An always-visible legend, placed near the first use of the codes. */
export const ApparatusLegend = () => (
  <p className="legend-d muted" aria-label="Geräte-Kürzel">
    {RESOURCE_CODES.map((c) => <span key={c}><Apparatus code={c} /> {apparatusName(c)}</span>)}
    <span>{LEGEND_NOTE}</span>
  </p>
)
