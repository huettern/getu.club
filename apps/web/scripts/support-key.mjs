// Makes the support key pair (ADR 0024 decision 1). Run once, on an offline machine: print the sheet and keep it offline, the public key becomes SUPPORT_PK and VITE_SUPPORT_PK. Nothing is written to disk.
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const vite = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, watch: null } })
try {
  const k = await vite.ssrLoadModule('/src/crypto/keys.ts')
  const { sheetText, parseSheet } = await vite.ssrLoadModule('/src/crypto/sheet.ts')
  await k.loadSodium()
  const { privateKey, publicKey } = k.boxKeypair()
  const sheet = sheetText(privateKey)
  const back = parseSheet(sheet)
  if (!back || k.hex(k.scalarBase(back)) !== k.hex(publicKey)) throw new Error('the sheet does not give the key back')
  console.log(`SUPPORT_PK=${k.hex(publicKey)}\nSupport sheet (secret, keep offline):\n${sheet}`)
  k.wipe(privateKey, back)
} finally {
  await vite.close()
}
