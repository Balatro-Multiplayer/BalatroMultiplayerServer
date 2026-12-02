// The Other privileges card: privileges that are not a staff role or instant
// queue access ('staff', 'bean', 'twelve', 'tester' ...). Pure: the card holds
// the state.
const MANAGED_ELSEWHERE = ['moderator', 'admin', 'instaqueue']

// The privileges the server knows by name, offered as suggestions.
export const KNOWN_PRIVILEGES = ['staff', 'bean', 'twelve', 'tester']

// The same format the server accepts (players.route.ts PRIVILEGE_PATTERN).
const PRIVILEGE_PATTERN = /^[a-z][a-z0-9_]{0,31}$/

export function otherPrivilegesOf(privileges: readonly string[]): string[] {
  return privileges.filter((p) => !MANAGED_ELSEWHERE.includes(p))
}

export function privilegesWithGrant(
  privileges: readonly string[],
  name: string
): string[] {
  return privileges.includes(name) ? [...privileges] : [...privileges, name]
}

export function privilegesWithout(
  privileges: readonly string[],
  name: string
): string[] {
  return privileges.filter((p) => p !== name)
}

// What a grant may do: a valid name this player does not hold, and a note.
export function grantError(
  privileges: readonly string[],
  name: string,
  note: string
): string | null {
  if (!PRIVILEGE_PATTERN.test(name))
    return 'A privilege is lowercase letters, digits and underscores, starting with a letter.'
  if (MANAGED_ELSEWHERE.includes(name))
    return `'${name}' is changed in its own card.`
  if (privileges.includes(name)) return 'This player already has it.'
  return removeError(note)
}

// A removal needs a note.
export function removeError(note: string): string | null {
  return note.trim() ? null : 'A change needs a note.'
}
