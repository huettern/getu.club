/** First and last name; the display name is derived by the server. `lastOptional`: a migrated person may keep an empty last name until it is edited. */
export function NameFields({ first, last, setFirst, setLast, lastOptional }: { first: string; last: string; setFirst: (v: string) => void; setLast: (v: string) => void; lastOptional?: boolean }) {
  return (
    <>
      <label>Vorname<input value={first} onChange={(e) => setFirst(e.target.value)} maxLength={100} autoComplete="off" required /></label>
      <label>Nachname<input value={last} onChange={(e) => setLast(e.target.value)} maxLength={100} autoComplete="off" required={!lastOptional} /></label>
    </>
  )
}
