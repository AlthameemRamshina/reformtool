/**
 * Open a role, or change one. The public link is made from the title when the role is
 * first opened and does not change afterwards, so a link already shared keeps working.
 */
import { useEffect, useState } from 'react';
import { useAct, useView } from '@/data';
import { saveOpening } from '@/data/actions';
import type { Opening } from '@/domain/types';
import { sortBy } from '@/lib/util';
import { Button, Dialog, Field, Input, Select, Textarea } from '@/ui';

export function OpeningDialog({ open, onOpenChange, opening, onSaved }: { open: boolean; onOpenChange: (open: boolean) => void; opening?: Opening | null; onSaved?: (o: Opening) => void }) {
  const v = useView();
  const run = useAct();
  const [title, setTitle] = useState('');
  const [boardId, setBoardId] = useState('');
  const [desk, setDesk] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');

  const editId = opening?.id ?? null;
  useEffect(() => {
    if (!open) return;
    setTitle(opening?.title ?? '');
    setBoardId(opening?.boardId ?? '');
    setDesk(opening?.desk ?? '');
    setDescription(opening?.description ?? '');
    setError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editId]);

  const boards = [{ value: '', label: 'No board (name the team below)' }, ...sortBy(v.boards.filter((b) => !b.archivedAt || b.id === boardId), (b) => b.position).map((b) => ({ value: b.id, label: b.name }))];

  const save = async () => {
    if (!title.trim()) {
      setError('Name the role.');
      return;
    }
    const saved = await run(() => saveOpening({ id: opening?.id, title, boardId: boardId || null, desk: boardId ? null : desk, description }), opening ? 'Role saved' : 'Role opened');
    if (!saved) return;
    onOpenChange(false);
    onSaved?.(saved);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={opening ? 'Edit the role' : 'Open a role'}
      description={opening ? 'The public link stays the same.' : 'It gets a public link people can apply on straight away.'}
      onSubmit={save}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={run.pending}>
            {opening ? 'Save role' : 'Open role'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        <Field label="Role" required error={error || undefined}>
          <Input
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setError('');
            }}
            placeholder="Motion designer"
            autoFocus
          />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Team">
            <Select value={boardId} onChange={setBoardId} options={boards} />
          </Field>
          {boardId ? null : (
            <Field label="Team name" hint="For a team without a board: Sales, Accounts.">
              <Input value={desk} onChange={(e) => setDesk(e.target.value)} />
            </Field>
          )}
        </div>
        <Field label="What the role is" hint="Shown on the public application page.">
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} />
        </Field>
      </div>
    </Dialog>
  );
}
