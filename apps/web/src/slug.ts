export const SLUG = /^[a-z0-9-]{2,40}$/

/** Suggests a URL slug for a club name: lower case, ä ö ü become ae oe ue, every other run of characters becomes `-`, trimmed, and at most 40 characters. */
export const slugify = (name: string) =>
  name.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 40).replace(/-+$/, '')
