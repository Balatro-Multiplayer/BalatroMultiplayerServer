import { describe, expect, test } from 'bun:test'
import {
  grantError,
  otherPrivilegesOf,
  privilegesWithGrant,
  privilegesWithout,
  removeError,
} from './other-privileges'

describe('other privileges', () => {
  test('leaves out the staff roles and instant queue access', () => {
    expect(
      otherPrivilegesOf(['admin', 'moderator', 'instaqueue', 'bean', 'staff'])
    ).toEqual(['bean', 'staff'])
  })

  test('adds and removes one privilege and keeps the rest', () => {
    expect(privilegesWithGrant(['admin', 'bean'], 'staff')).toEqual([
      'admin',
      'bean',
      'staff',
    ])
    expect(privilegesWithGrant(['bean'], 'bean')).toEqual(['bean'])
    expect(privilegesWithout(['admin', 'bean'], 'bean')).toEqual(['admin'])
  })

  test('wants a valid new name and a note', () => {
    expect(grantError([], 'twelve', 'badge')).toBeNull()
    expect(grantError([], 'Twelve', 'badge')).toContain('lowercase')
    expect(grantError([], '', 'badge')).toContain('lowercase')
    expect(grantError(['bean'], 'bean', 'badge')).toContain('already')
    expect(grantError([], 'admin', 'badge')).toContain('own card')
    expect(grantError([], 'twelve', '  ')).toContain('note')
    expect(removeError('')).toContain('note')
    expect(removeError('done')).toBeNull()
  })
})
