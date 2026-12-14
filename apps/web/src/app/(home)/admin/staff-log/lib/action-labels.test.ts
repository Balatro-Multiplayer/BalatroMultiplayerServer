import { describe, expect, test } from 'bun:test'
import { actionTextOf } from './action-labels'

describe('actionTextOf', () => {
  test('names the role on a grant and a removal', () => {
    expect(actionTextOf('role_grant', { role: 'staff' })).toBe('Give role: staff')
    expect(actionTextOf('role_remove', { role: 'bean' })).toBe(
      'Remove role: bean'
    )
  })

  test('falls back to the plain label with no role in the detail', () => {
    expect(actionTextOf('role_grant', null)).toBe('Give role')
    expect(actionTextOf('role_grant', { role: 5 })).toBe('Give role')
  })

  test('leaves other actions alone', () => {
    expect(actionTextOf('warn', { role: 'staff' })).toBe('Warning')
    expect(actionTextOf('some_new_action', null)).toBe('some new action')
  })
})
