'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { useParams, useSearchParams } from 'next/navigation'
import { useMemo } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { ApiError, apiFetch } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { isModerator as isStaffPlayer } from '@/lib/auth/privilege-checks'
import { ContestButton } from '../components/contest-button'
import { GameLogView } from '../components/game-log/game-log-view'
import { PlayerLabel } from '../components/player-label'
import { ShareButtons } from '../components/share-buttons'
import { StaffMatchView } from '../components/staff-match-view'
import { RunStatusBadge } from '../components/status-badge'
import { ViewAsPlayerToggle } from '../components/view-as-player-toggle'
import { decodePlayerLogs } from '../lib/decode-player-logs'
import { buildGameLog } from '../lib/game-log/build-game-log'
import {
  hiddenPlayerIds,
  isViewAsPlayer,
  matchLink,
  shareControl,
  withOwnSideShared,
} from '../lib/match-view'
import type { RunReplayResponse } from '../lib/types'

function BackLink() {
  const { isLoggedIn } = useAuth()
  if (!isLoggedIn) return null
  return (
    <Link href='/matches' className='text-bal-blue text-sm hover:underline'>
      ← Back to My Matches
    </Link>
  )
}

export default function MatchPage() {
  const { pending, player } = useAuth()
  const runId = useParams().runId as string
  const queryClient = useQueryClient()
  const searchParams = useSearchParams()
  const fromItem = Number.parseInt(searchParams.get('item') ?? '', 10)
  // Only moderators and admins get the toggle; anyone else asking for it gets
  // the normal view, which the server also decides.
  const isStaff = isStaffPlayer(player)
  const asPlayer = isStaff && isViewAsPlayer(searchParams.get('view'))
  const queryKey = ['match-replay', runId, player?.id ?? null, asPlayer]

  // No login needed: the API decides what this viewer may see.
  const { data, error, isLoading } = useQuery<RunReplayResponse>({
    queryKey,
    queryFn: () => apiFetch(`/runs/${runId}/replay${asPlayer ? '?asPlayer=1' : ''}`),
    enabled: !pending,
    retry: false,
  })

  const shareMutation = useMutation({
    mutationFn: (share: boolean) =>
      apiFetch<{ shared: boolean }>(`/runs/${runId}/share`, {
        method: share ? 'POST' : 'DELETE',
      }),
    onSuccess: ({ shared }) =>
      queryClient.setQueryData<RunReplayResponse>(queryKey, (old) =>
        old ? withOwnSideShared(old, shared) : old
      ),
  })

  const { decoded, failures } = useMemo(
    () => decodePlayerLogs(data?.logs ?? []),
    [data]
  )
  const gameLog = useMemo(() => buildGameLog(decoded), [decoded])
  const hidden = useMemo(() => hiddenPlayerIds(data?.logs ?? []), [data])
  const names = useMemo(
    () => new Map((data?.logs ?? []).map((l) => [l.playerId, l.displayName])),
    [data]
  )

  const message =
    error instanceof ApiError && error.status === 404
      ? 'Match not found.'
      : error
        ? 'Failed to load this match. Please try again later.'
        : pending || isLoading || !data
          ? 'Loading…'
          : null

  if (message || !data) {
    return (
      <div className='container max-w-lg space-y-4 py-8'>
        <BackLink />
        <p className='text-muted-foreground'>{message}</p>
      </div>
    )
  }

  const viewerId = data.viewer.playerId ?? null
  const share = shareControl(data)
  const isModerator = data.viewer.role === 'moderator'

  const failureNotes =
    failures.length > 0 ? (
      <Card className='border-destructive/40'>
        <CardContent className='space-y-1 pt-6 text-destructive text-sm'>
          {failures.map((f) => (
            <p key={f.playerId}>
              Player {names.get(f.playerId) ?? f.playerId.slice(0, 8)}: {f.error}
            </p>
          ))}
        </CardContent>
      </Card>
    ) : null

  const viewToggle = isStaff ? <ViewAsPlayerToggle active={asPlayer} /> : null

  if (isModerator) {
    return (
      <StaffMatchView
        runId={runId}
        data={data}
        gameLog={gameLog}
        names={names}
        hidden={hidden}
        failureNotes={failureNotes}
        fromItem={Number.isInteger(fromItem) ? fromItem : null}
        shareSlot={
          <>
            {viewToggle}
            {share && (
              <ShareButtons
                link={() => matchLink(window.location.origin, runId)}
                shared={share.shared}
                busy={shareMutation.isPending}
                onToggle={() => shareMutation.mutate(!share.shared)}
              />
            )}
          </>
        }
      />
    )
  }

  return (
    <div className='container max-w-[110rem] space-y-6 py-8'>
      <div className='space-y-1'>
        <BackLink />
        <div className='flex flex-wrap items-center gap-3'>
          <h1 className='font-bold text-2xl tracking-tight'>Match Log</h1>
          <RunStatusBadge status={data.run.status} />
          {viewToggle}
          {share && (
            <ShareButtons
              link={() => matchLink(window.location.origin, runId)}
              shared={share.shared}
              busy={shareMutation.isPending}
              onToggle={() => shareMutation.mutate(!share.shared)}
            />
          )}
        </div>
        <p className='text-muted-foreground text-sm'>
          {data.run.modId}
          {data.run.lobbyCode && ` · Lobby ${data.run.lobbyCode}`} · Started{' '}
          {new Date(data.run.startedAt).toLocaleString()}
        </p>
        {data.viewer.role === 'participant' && <ContestButton runId={runId} />}
        {share && (
          <p className='text-muted-foreground text-xs'>
            {share.shared
              ? 'Your side is shared. Anyone with the link can see it.'
              : 'Only you and your opponents can see your side. Share it to let anyone with the link see it.'}
          </p>
        )}
        {shareMutation.isError && (
          <p className='text-destructive text-sm'>
            Could not change sharing. Please try again.
          </p>
        )}
      </div>

      {failureNotes}

      {gameLog.players.length === 0 ? (
        <p className='text-muted-foreground text-sm'>
          No player logs were recorded for this match.
        </p>
      ) : (
        <GameLogView
          log={gameLog}
          hiddenPlayerIds={hidden}
          viewerId={viewerId}
          playerLabel={(id) => (
            <PlayerLabel
              playerId={id}
              displayName={names.get(id)}
              viewerId={viewerId}
            />
          )}
        />
      )}
    </div>
  )
}
