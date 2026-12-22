import { describe, expect, it } from 'vitest'
import { errText } from './act'
import { ApiError } from './api'
import { toggleTimes, trainingNames, trainingTimeOptions, timeLabel, uncoveredText, countsLine, courseStatus, CoursePerson, dateList, exportBounds, exportRangeError, kindTiles, newCourseDefaults, numberError, peopleHead, seasonRange, seasonText, shownPeople, warningLink, warningText } from './jsCourse'

const AUG = { startMonth: 8, startDay: 1 }
const person = (id: string, jsNumber: string | null): CoursePerson => ({ personId: id, name: id, inCourseAs: 'participant', groups: [], jsNumber })

describe('J+S course logic', () => {
  it('finds the season around a day, labelled 2026/27, or the year for a calendar-year season', () => {
    expect(seasonRange(AUG, '2026-11-27')).toEqual({ start: '2026-08-01', end: '2027-07-31', label: '2026/27' })
    expect(seasonRange(AUG, '2026-07-31')).toEqual({ start: '2025-08-01', end: '2026-07-31', label: '2025/26' })
    expect(seasonRange(AUG, '2026-08-01').start).toBe('2026-08-01')
    expect(seasonRange({ startMonth: 1, startDay: 1 }, '2026-11-27')).toEqual({ start: '2026-01-01', end: '2026-12-31', label: '2026' })
    expect(seasonRange({ startMonth: 9, startDay: 15 }, '2026-03-01')).toEqual({ start: '2025-09-15', end: '2026-09-14', label: '2025/26' })
  })
  it('words the season line and the defaults of a new course', () => {
    expect(seasonText(AUG, '2026-11-27')).toBe('Endet am Tag davor: 31. Juli. Aktuelle Saison 2026/27 · 1. Aug. 2026 – 31. Juli 2027.')
    expect(newCourseDefaults(AUG, '2026-11-27')).toEqual({ from: '2026-08-01', to: '2027-07-31' })
  })
  it('words the counts and the tiles', () => {
    const c = { days: 34, groups: 6, participants: 36, leaders: 5, trainings: 28, competitions: 3, trainingDays: 2, camps: 1 }
    expect(countsLine(c)).toBe('34 Tage · 6 Gruppen · 36 Turner:innen · 5 Leitungen')
    expect(countsLine({ ...c, days: 1, groups: 1, participants: 1, leaders: 1 })).toBe('1 Tag · 1 Gruppe · 1 Turner:in · 1 Leitung')
    expect(kindTiles(c)).toEqual([{ n: 28, label: 'Trainings' }, { n: 3, label: 'Wettkämpfe', note: 'nicht im Export' }, { n: 2, label: 'Trainingstage', note: 'nicht im Export' }, { n: 1, label: 'Lagertag', note: 'nicht im Export' }])
    expect(kindTiles({ ...c, trainings: 0, competitions: 0, trainingDays: 0, camps: 2 })).toEqual([{ n: 2, label: 'Lagertage', note: 'nicht im Export' }])
  })
  it('lists dates with the year once, or on each date across a year change', () => {
    expect(dateList(['2026-11-18'])).toBe('Mi, 18. Nov. 2026')
    expect(dateList(['2026-11-03', '2026-11-06'])).toBe('Di, 3. Nov. und Fr, 6. Nov. 2026')
    expect(dateList(['2026-11-03', '2026-11-06', '2026-11-10'])).toBe('Di, 3. Nov., Fr, 6. Nov. und Di, 10. Nov. 2026')
    expect(dateList(['2026-12-29', '2027-01-05'])).toBe('Di, 29. Dez. 2026 und Di, 5. Jan. 2027')
  })
  it('words the warnings of the preview and where they link', () => {
    const base = { dates: [], groupId: null, groupName: null, people: [] }
    const no = { ...base, kind: 'no_number' as const, people: ['Patrick', 'Larissa'].map((name) => ({ id: name, name })) }
    expect(warningText(no)).toBe('Patrick, Larissa: keine J+S-Nummer, werden weggelassen.')
    expect(warningLink(no)).toBeNull()
    const lead = { ...base, kind: 'no_leader' as const, dates: ['2026-11-18'], groupId: 'g', groupName: 'Ti 4' }
    expect(warningText(lead)).toBe('Mi, 18. Nov. 2026 · Ti 4: keine Leitung erfasst.')
    expect(warningLink(lead)).toEqual({ label: 'In der Anwesenheit öffnen', to: '/anwesenheit?date=2026-11-18' })
    expect(warningText({ ...lead, kind: 'not_recorded', dates: ['2026-11-03', '2026-11-06'], groupName: 'Tu 2' })).toBe('Di, 3. Nov. und Fr, 6. Nov. 2026 · Tu 2: Training laut Plan, keine Anwesenheit erfasst.')
  })
  it('words the status and the people line', () => {
    expect(courseStatus({ missingNumbers: 5 })).toBe('5 fehlen')
    expect(courseStatus({ missingNumbers: 0 })).toBe('Vollständig')
    expect(peopleHead(41, 5)).toBe('41 Personen · 5 Nummern fehlen')
    expect(peopleHead(1, 1)).toBe('1 Person · 1 Nummer fehlt')
    expect(peopleHead(15, 0)).toBe('15 Personen · alle Nummern vorhanden')
  })
  it('checks a J+S number before saving and words the refusals', () => {
    expect(numberError('')).toBe('')
    expect(numberError(' 1234567 ')).toBe('')
    expect(numberError('12345678901')).toBe('4 bis 10 Ziffern.')
    expect(numberError('123')).toBe('4 bis 10 Ziffern.')
    expect(numberError('12a45')).toBe('4 bis 10 Ziffern.')
    expect(errText(new ApiError(409, 'js_number_taken'))).toBe('Diese J+S-Nummer gehört schon jemand anderem.')
  })
  it('bounds an export: course start to today or the course end, inside the course and the past', () => {
    const c = { from: '2026-08-01', to: '2027-07-31' }
    expect(exportBounds(c, '2026-11-27')).toEqual({ from: '2026-08-01', to: '2026-11-27' })
    expect(exportBounds(c, '2028-01-01')).toEqual({ from: '2026-08-01', to: '2027-07-31' })
    expect(exportRangeError(c, '2026-08-01', '2026-11-27', '2026-11-27')).toBe('')
    expect(exportRangeError(c, '2026-08-01', '2026-11-28', '2026-11-27')).toBe('Das Enddatum liegt in der Zukunft.')
    expect(exportRangeError(c, '2026-07-01', '2026-09-01', '2026-11-27')).toBe('Der Zeitraum liegt ausserhalb des Kurses.')
    expect(exportRangeError(c, '2026-09-02', '2026-09-01', '2026-11-27')).toBe('Das Startdatum liegt nach dem Enddatum.')
    expect(exportRangeError(c, '', '2026-09-01', '2026-11-27')).toBe('Wähle Start- und Enddatum.')
  })
  it('keeps just-filled rows in the gaps view until reload', () => {
    const all = [person('a', null), person('b', '1111'), person('c', '2222')]
    expect(shownPeople(all, true, new Set()).map((p) => p.personId)).toEqual(['a'])
    expect(shownPeople(all, true, new Set(['c'])).map((p) => p.personId)).toEqual(['a', 'c'])
    expect(shownPeople(all, false, new Set())).toHaveLength(3)
  })
})

describe('J+S course times', () => {
  const t = { id: 'T', name: 'Tu', times: [{ weekday: 3, startTime: '18:00' }, { weekday: 1, startTime: '17:30' }, { weekday: 1, startTime: '17:30' }] }
  const one = { trainingId: 'T', weekday: 1, startTime: '17:30' }
  it('lists the current times once, plus selected ones that left the plan', () => {
    expect(trainingTimeOptions(t, [{ trainingId: 'T', weekday: 2, startTime: '09:00' }, { trainingId: 'X', weekday: 1, startTime: '10:00' }]).map((o) => [timeLabel(o), o.gone]))
      .toEqual([['Mo 17:30', false], ['Di 09:00', true], ['Mi 18:00', false]])
  })
  it('adds and removes times without duplicates', () => {
    const all = trainingTimeOptions(t, []).map(({ gone, ...o }) => o)
    expect(toggleTimes([one], all, true)).toHaveLength(2)
    expect(toggleTimes(all, all, false)).toEqual([])
    expect(toggleTimes([], [one], true)).toEqual([one])
  })
  it('names the trainings and words the uncovered sessions', () => {
    expect(trainingNames([one], [{ id: 'T', name: 'Tu' }, { id: 'U', name: 'Ti' }])).toBe('Tu')
    expect([uncoveredText(0), uncoveredText(1), uncoveredText(3)]).toEqual(['', '1 geplantes Training liegt in keinem Kurs und fehlt im Export.', '3 geplante Trainings liegen in keinem Kurs und fehlen im Export.'])
  })
})
