import sodium from 'libsodium-wrappers-sumo'
import v from '../../crypto/vectors/v1/primitives.json'

await sodium.ready
const out = document.getElementById('out')!
const run = document.getElementById('run') as HTMLButtonElement
const copy = document.getElementById('copy') as HTMLButtonElement
const salt = sodium.from_hex(v.pwhash_argon2id13[0].salt)
const pwhash = (mem: number) => sodium.crypto_pwhash(32, 'correct horse', salt, 3, mem, sodium.crypto_pwhash_ALG_ARGON2ID13)
const ms = (mem: number) => {
  const t = performance.now()
  pwhash(mem)
  return Math.round(performance.now() - t)
}
// The browser must paint the status text before the blocking hash starts.
const tick = () => new Promise((r) => setTimeout(r, 50))

run.onclick = async () => {
  run.disabled = true
  const nav = navigator as Navigator & { deviceMemory?: number }
  const lines = [
    `Gerät: ${nav.userAgent}`,
    `RAM: ${nav.deviceMemory ? `≈ ${nav.deviceMemory} GiB` : 'unbekannt'}, Kerne: ${nav.hardwareConcurrency}`,
    `libsodium: ${sodium.sodium_version_string()}`,
  ]
  const show = () => (out.textContent = lines.join('\n'))
  show()
  const results: Record<number, number[]> = { 64: [], 32: [] }
  const errors: Record<number, string> = {}
  // The cold run comes first: later hashes reuse the WebAssembly memory that this one grows.
  for (const [mem, runs] of [[64, 1], [64, 5], [32, 6]] as const) {
    for (let i = 0; i < runs && !errors[mem]; i++) {
      lines.push(`${mem} MiB: läuft ...`)
      show()
      await tick()
      try {
        results[mem].push(ms(mem * 1048576))
      } catch (e) {
        errors[mem] = String(e)
      }
      lines.pop()
    }
    if (mem === 64 && runs === 1) {
      let bad = 0
      for (const c of v.pwhash_argon2id13) {
        await tick()
        const ok = sodium.to_hex(sodium.crypto_pwhash(32, c.password, sodium.from_hex(c.salt), c.ops, c.mem, sodium.crypto_pwhash_ALG_ARGON2ID13)) === c.hash
        lines.push(`Vektor ${c.name}: ${ok ? 'OK' : 'FEHLER'}`)
        if (!ok) bad++
        show()
      }
      lines.push(bad ? `Vektoren: ${bad} FEHLER` : 'Vektoren: alle OK')
    }
  }
  for (const mem of [64, 32]) {
    const [cold, ...rest] = results[mem]
    const warm = rest.sort((a, b) => a - b)
    lines.push(errors[mem] ? `${mem} MiB: Fehler ${errors[mem]}` : `${mem} MiB, ops 3: kalt ${cold} ms, Median ${warm[2]} ms, Max ${warm[4]} ms`)
  }
  lines.push('Fertig')
  show()
  copy.hidden = false
  run.disabled = false
}
// navigator.clipboard is missing on plain http over the LAN, so the text is selected for a manual copy.
copy.onclick = () => {
  if (navigator.clipboard) return void navigator.clipboard.writeText(out.textContent ?? '')
  getSelection()?.selectAllChildren(out)
  alert('Text markiert, jetzt manuell kopieren.')
}
