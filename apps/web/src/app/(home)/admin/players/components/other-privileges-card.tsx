'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { apiFetch } from '@/lib/api'
import {
  grantError,
  KNOWN_PRIVILEGES,
  otherPrivilegesOf,
  privilegesWithGrant,
  privilegesWithout,
  removeError,
} from '../lib/other-privileges'

// Admins only: give or take away any other privilege ('staff', 'bean',
// 'twelve', 'tester' ...). Each change needs a note and goes in the staff log
// with the privilege's name.
export function OtherPrivilegesCard({
  playerId,
  privileges,
}: {
  playerId: string
  privileges: string[]
}) {
  const qc = useQueryClient()
  const held = otherPrivilegesOf(privileges)
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const picked = name.trim().toLowerCase()
  const grantProblem = grantError(privileges, picked, note)
  const removeProblem = removeError(note)

  const change = useMutation({
    mutationFn: (next: string[]) =>
      apiFetch(`/webadmin/players/${playerId}/privileges`, {
        method: 'PATCH',
        body: JSON.stringify({ privileges: next, reason: note.trim() }),
      }),
    onSuccess: () => {
      setName('')
      setNote('')
      qc.invalidateQueries({ queryKey: ['admin-player-page', playerId] })
      qc.invalidateQueries({ queryKey: ['admin-player-log', playerId] })
    },
  })

  return (
    <section
      className='space-y-3 rounded-lg border border-border bg-card/80 p-4'
      data-testid='other-privileges-card'
    >
      <h3 className='font-pixel text-lg uppercase tracking-wide'>
        Other privileges
        <span className='ml-2 rounded border border-bal-gold px-1 text-bal-gold text-xs'>
          Admin
        </span>
      </h3>
      {held.length === 0 ? (
        <p className='text-muted-foreground text-sm'>
          This player has no other privileges.
        </p>
      ) : (
        <ul className='flex flex-wrap gap-1' data-testid='held-privileges'>
          {held.map((p) => (
            <li
              key={p}
              className='flex items-center gap-1 rounded border border-border px-2 py-0.5 text-sm'
            >
              {p}
              <button
                type='button'
                aria-label={`Remove ${p}`}
                title={removeProblem ?? `Remove ${p}`}
                disabled={removeProblem !== null || change.isPending}
                onClick={() => change.mutate(privilegesWithout(privileges, p))}
                className='text-muted-foreground hover:text-bal-red disabled:opacity-40'
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <Input
        list='known-privileges'
        placeholder='Privilege to give (staff, bean, twelve…)'
        value={name}
        onChange={(e) => setName(e.target.value)}
        aria-label='Privilege to give'
      />
      <datalist id='known-privileges'>
        {KNOWN_PRIVILEGES.filter((p) => !privileges.includes(p)).map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
      <Input
        placeholder='Note for the staff log'
        value={note}
        onChange={(e) => setNote(e.target.value)}
        aria-label='Note for the privilege change'
      />
      {change.error && (
        <p className='text-bal-red text-sm' role='alert'>
          {change.error.message}
        </p>
      )}
      <Button
        size='sm'
        disabled={grantProblem !== null || change.isPending}
        title={grantProblem ?? undefined}
        onClick={() => change.mutate(privilegesWithGrant(privileges, picked))}
      >
        {change.isPending ? 'Saving…' : 'Give privilege'}
      </Button>
    </section>
  )
}
