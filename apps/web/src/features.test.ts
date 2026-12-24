import { describe, expect, it } from 'vitest'
import { Feature } from './api'
import { changeText, setFeature } from './features'

const ALL: Feature[] = ['trainingsplan', 'attendance', 'elements', 'lists']

describe('features', () => {
  it('switching on adds the prerequisite', () => {
    expect(setFeature([], 'lists', true)).toEqual(['elements', 'lists'])
    expect(setFeature([], 'attendance', true)).toEqual(['trainingsplan', 'attendance'])
    expect(setFeature(['elements'], 'trainingsplan', true)).toEqual(['trainingsplan', 'elements'])
  })
  it('switching off removes what needs it', () => {
    expect(setFeature(ALL, 'elements', false)).toEqual(['trainingsplan', 'attendance'])
    expect(setFeature(ALL, 'trainingsplan', false)).toEqual(['elements', 'lists'])
    expect(setFeature(ALL, 'lists', false)).toEqual(['trainingsplan', 'attendance', 'elements'])
  })
  it('keeps the fixed order and leaves an unaffected set alone', () => {
    expect(setFeature(['lists', 'elements'], 'trainingsplan', true)).toEqual(['trainingsplan', 'elements', 'lists'])
    expect(setFeature(['trainingsplan'], 'attendance', false)).toEqual(['trainingsplan'])
  })
  it('contests needs nothing and is labelled Wettkämpfe', () => {
    expect(setFeature([], 'contests', true)).toEqual(['contests'])
    expect(changeText([], ['contests'])).toBe('1 Änderung: Wettkämpfe an')
  })
  it('words the change for the save bar', () => {
    expect(changeText(ALL, ALL)).toBe('')
    expect(changeText(ALL, ['trainingsplan', 'attendance', 'elements'])).toBe('1 Änderung: Übungen und Listen aus')
    expect(changeText(['trainingsplan', 'attendance'], ALL)).toBe('2 Änderungen: Elemente und Übungen und Listen an')
    expect(changeText(['trainingsplan', 'attendance'], ['elements'])).toBe('3 Änderungen: Elemente an, Trainingsplan und Anwesenheit aus')
  })
})
