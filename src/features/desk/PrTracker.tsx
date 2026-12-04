/**
 * /projects/pr — the PR tracker: the month's features and the coverage log on one tab,
 * the media list on the other.
 *
 * Seeing it needs `pr.view`. Recording pitches and coverage, adding a feature and keeping
 * the media list need `pr.edit` (a feature also needs the right to edit, or to create,
 * that task).
 *
 * In the address: tab (features | media), then each tab's own filters.
 */
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useView } from '@/data';
import { isMonthKey } from '@/lib/dates';
import { useQuery } from '@/shell/params';
import { Button, NoAccess, PageHeader, Tabs } from '@/ui';
import { MediaList } from './MediaList';
import { FeatureDialog } from './PrDialogs';
import { PrFeatures } from './PrFeatures';
import { isFeature, prBoardIds } from './prLib';

type Tab = 'features' | 'media';

/** Each tab's filters leave the address when the other tab is opened. */
const TAB_KEYS: Record<Tab, string[]> = {
  features: ['month', 'client', 'publication', 'from', 'to'],
  media: ['q', 'beat', 'pitched', 'show'],
};

export default function PrTracker() {
  const v = useView();
  if (!v.can('pr.view')) {
    return (
      <>
        <PageHeader title="PR tracker" />
        <NoAccess what="the PR tracker" />
      </>
    );
  }
  return <PrPage />;
}

function PrPage() {
  const v = useView();
  const q = useQuery();
  const [adding, setAdding] = useState<Tab | null>(null);
  const tab: Tab = q.get('tab') === 'media' ? 'media' : 'features';
  const month = isMonthKey(q.get('month')) ? q.get('month') : v.month;

  const features = v.tasks.filter(isFeature);
  const contacts = v.mediaContacts.filter((c) => !c.archivedAt).length;
  const boards = prBoardIds(v);
  const canAddFeature = v.can('pr.edit') && v.can('tasks.create') && v.activeBoards.some((b) => boards.has(b.id));

  const action =
    tab === 'media' ? (
      v.can('pr.edit') ? (
        <Button variant="primary" icon={Plus} onClick={() => setAdding('media')}>
          Add contact
        </Button>
      ) : null
    ) : canAddFeature ? (
      <Button variant="primary" icon={Plus} onClick={() => setAdding('features')}>
        Add a feature
      </Button>
    ) : null;

  return (
    <>
      <PageHeader title="PR tracker" sub={tab === 'media' ? 'Who the desk pitches to' : 'From pitch to published'} actions={action} />
      <Tabs
        aria-label="PR tracker"
        value={tab}
        onChange={(t) => q.set({ tab: t === 'features' ? null : t, ...Object.fromEntries(TAB_KEYS[tab].map((k) => [k, null])) })}
        tabs={[
          { value: 'features', label: 'Features', count: features.filter((t) => t.workMonth === v.month).length },
          { value: 'media', label: 'Media list', count: contacts },
        ]}
      />
      {tab === 'media' ? <MediaList adding={adding === 'media'} onAddingChange={(o) => setAdding(o ? 'media' : null)} /> : <PrFeatures />}
      <FeatureDialog open={adding === 'features'} onOpenChange={(o) => setAdding(o ? 'features' : null)} month={month} clientId={q.get('client') || null} />
    </>
  );
}
