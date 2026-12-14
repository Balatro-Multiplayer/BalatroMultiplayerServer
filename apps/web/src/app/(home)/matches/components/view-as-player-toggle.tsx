'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { withViewAsPlayer } from '../lib/match-view'

// Staff only: switches the match page between the staff view and what a
// normal player sees, so staff can try the Contest flow. The choice lives in
// the URL (?view=player).
export function ViewAsPlayerToggle({ active }: { active: boolean }) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()

  return (
    <Button
      size='sm'
      variant={active ? 'default' : 'outline'}
      aria-pressed={active}
      onClick={() =>
        router.replace(withViewAsPlayer(pathname, params.toString(), !active))
      }
    >
      {active ? 'Back to staff view' : 'View as player'}
    </Button>
  )
}
