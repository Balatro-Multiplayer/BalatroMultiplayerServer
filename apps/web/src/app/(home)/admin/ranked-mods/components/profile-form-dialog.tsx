import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { ProfileForm } from './ranked-mods-types'

export function ProfileFormDialog({
  open,
  mode,
  form,
  isPending,
  onFormChange,
  onSave,
  onClose,
}: {
  open: boolean
  mode: 'create' | 'edit'
  form: ProfileForm
  isPending: boolean
  onFormChange: (f: ProfileForm) => void
  onSave: () => void
  onClose: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className='sm:max-w-[500px]'>
        <DialogHeader>
          <DialogTitle>
            {mode === 'create' ? 'New mod profile' : 'Edit profile'}
          </DialogTitle>
          <DialogDescription>
            A named mod list the launcher offers as a preset. The launcher
            finds it by its slug, so changing the slug of a profile in use
            breaks the link.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            onSave()
          }}
          className='space-y-4'
        >
          <div className='space-y-2'>
            <Label htmlFor='profile-name'>Name</Label>
            <Input
              id='profile-name'
              value={form.name}
              onChange={(e) => onFormChange({ ...form, name: e.target.value })}
              required
            />
          </div>
          <div className='space-y-2'>
            <Label htmlFor='profile-slug'>Slug</Label>
            <Input
              id='profile-slug'
              className='font-mono'
              placeholder='mppvp'
              value={form.slug}
              onChange={(e) =>
                onFormChange({ ...form, slug: e.target.value.toLowerCase() })
              }
              pattern='[a-z0-9][a-z0-9\-]*'
              title='Lowercase letters, digits and dashes'
              required
            />
          </div>
          <div className='space-y-2'>
            <Label htmlFor='profile-description'>Description</Label>
            <Input
              id='profile-description'
              value={form.description}
              onChange={(e) =>
                onFormChange({ ...form, description: e.target.value })
              }
            />
          </div>
          <div className='space-y-2'>
            <Label htmlFor='profile-mode'>New profile mode</Label>
            <select
              id='profile-mode'
              className='border-input bg-background h-9 w-full rounded-md border px-3 text-sm'
              value={form.mode}
              onChange={(e) =>
                onFormChange({
                  ...form,
                  mode: e.target.value as ProfileForm['mode'],
                })
              }
            >
              <option value='custom'>Custom (Casual)</option>
              <option value='ranked'>Ranked</option>
            </select>
            <p className='text-muted-foreground text-xs'>
              The mode the launcher pre-selects when a player creates a profile
              from this preset. They can still change it.
            </p>
          </div>
          <DialogFooter>
            <Button type='button' variant='outline' onClick={onClose}>
              Cancel
            </Button>
            <Button
              type='submit'
              disabled={isPending || !form.name || !form.slug}
            >
              {isPending ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
