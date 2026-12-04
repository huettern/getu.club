export const SLUG = /^[a-z0-9-]{2,40}$/

/** Club name to slug suggestion: lower case, ä ö ü → ae oe ue, every other run of characters → `-`, trimmed, at most 40. */
export const slugify = (name: string) =>
  name.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 40).replace(/-+$/, '')
