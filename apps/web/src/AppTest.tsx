import { useQuery } from '@tanstack/react-query'
import { Navigate } from 'react-router-dom'
import { api, AppLinks } from './api'
import { keyState } from './crypto/store'

/** A support session may not read the links, so it asks for none. */
export const useAppLinks = () => useQuery({ queryKey: ['app-links'], queryFn: api.appLinks, enabled: !keyState().support })

type Platform = 'android' | 'ios'
const complete = (l?: AppLinks): Platform[] => (['android', 'ios'] as const).filter((p) => (p === 'android' ? l?.androidTestGroupUrl && l.androidTestUrl : l?.iosTestUrl))
export const hasAppTest = (l?: AppLinks) => complete(l).length > 0

/** A phone sees its own platform if that one has a test, everyone else all that have one. */
export function platforms(links: AppLinks, userAgent: string, touchPoints: number): Platform[] {
  const all = complete(links)
  // iPadOS calls itself a Mac, but has a touch screen.
  const own = /Android/.test(userAgent) ? 'android' : /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1) ? 'ios' : undefined
  return own && all.includes(own) ? [own] : all
}

const Ext = ({ href, children }: { href: string; children: string }) => <a className="btn" href={href} target="_blank" rel="noreferrer">{children}</a>

/** «Optionen › Mein Konto › App»: how to become a tester of the phone apps. */
export function AppTest() {
  const { data: links, isError } = useAppLinks()
  if (keyState().support) return <Navigate to="/optionen" replace />
  const shown = links ? platforms(links, navigator.userAgent, navigator.maxTouchPoints) : []
  return (
    <div className="options">
      <h2>App fürs Telefon</h2>
      {isError && <p role="alert" className="error">Die Links konnten nicht geladen werden.</p>}
      {links && !shown.length && <p>Zurzeit gibt es keinen offenen Test.</p>}
      {shown.length > 0 && <p>Die Apps sind noch im Test. Mach mit: Installiere die App und bleib mindestens 14 Tage dabei. Du meldest dich mit deinem gewohnten Login an.</p>}
      {links && shown.includes('android') && (
        <>
          <h3>Android</h3>
          <p>Verwende bei beiden Schritten das Google-Konto, mit dem du auf dem Telefon im Play Store angemeldet bist.</p>
          <ol>
            <li><Ext href={links.androidTestGroupUrl}>Google-Gruppe beitreten</Ext><p>Tippe dort auf «Gruppe beitreten».</p></li>
            <li><Ext href={links.androidTestUrl}>Tester:in werden</Ext><p>Bestätige dort und installiere die App über den Link zum Play Store. Klappt es nicht sofort, warte ein paar Minuten.</p></li>
          </ol>
          <p className="muted">Google kennt damit deine E-Mail-Adresse als Testperson, und die GeTu.club-Betreuung sieht sie in der Gruppe.</p>
        </>
      )}
      {links && shown.includes('ios') && (
        <>
          <h3>iPhone und iPad</h3>
          <ol>
            <li><Ext href="https://apps.apple.com/app/testflight/id899247664">TestFlight installieren</Ext></li>
            <li><Ext href={links.iosTestUrl}>Test beitreten</Ext></li>
          </ol>
        </>
      )}
    </div>
  )
}
