import { useQuery } from '@tanstack/react-query'
import { verifyBuild } from './buildDigest'
import { APP_VERSION } from './api'

/** Public page: hashes the files this server serves now and compares them with `build.json` (crypto spec §10). */
export function VerifyBuild() {
  const q = useQuery({ queryKey: ['verify-build'], queryFn: () => verifyBuild(), retry: false, staleTime: Infinity })
  const v = q.data
  return (
    <main className="card" style={{ maxWidth: 720, margin: '2rem auto' }}>
      <h1>Prüfsumme der App prüfen</h1>
      <p>Diese Seite berechnet in deinem Browser eine Prüfsumme: einen kurzen Buchstaben- und Zahlencode, der sich ändert, sobald sich auch nur eine Datei ändert. Berechnet wird er aus allen Dateien, die dieser Server gerade an dich ausliefert (App {APP_VERSION}).</p>
      {q.isPending && <p>Wird berechnet …</p>}
      {q.isError && <p role="alert">Die Prüfsumme konnte nicht berechnet werden. Die Datei build.json fehlt oder kann nicht gelesen werden.</p>}
      {v && (
        <>
          <p>Berechnet von dieser App: <code style={{ wordBreak: 'break-all' }}>{v.digest}</code></p>
          <p>Laut build.json (der Liste mit den echten Prüfsummen): <code style={{ wordBreak: 'break-all' }}>{v.manifest.digest}</code></p>
          {v.bad.length === 0 && v.listDigest === v.manifest.digest
            ? <p>Die Dateien dieser App stimmen mit build.json überein.</p>
            : <p role="alert">Achtung: Die Dateien dieser App stimmen nicht mit build.json überein{v.bad.length > 0 && <>: {v.bad.join(', ')}</>}. Bitte nutze die App vorerst nicht.</p>}
          <p>Diese Seite läuft in dem Code, den sie prüft. Ein manipulierter Server könnte hier jeden Wert anzeigen. Sie findet nur Teiländerungen und Pannen, zum Beispiel einen veralteten Zwischenspeicher oder ein halb fertiges Update. Sicher ist nur eine Prüfsumme, die du ausserhalb des Browsers berechnest und mit der Version {v.manifest.version || '–'} auf GitHub («Releases») vergleichst: Anleitung unter «Verifying the web build» in der Dokumentation zum eigenen Betrieb. Für den täglichen Gebrauch sind die Apps für Android und iPhone sicherer.</p>
        </>
      )}
    </main>
  )
}
