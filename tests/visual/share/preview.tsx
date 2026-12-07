import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { getPageInfo } from '@/lib/page';
import { emptyData, type Thread } from '@/lib/types';
import { Drawer } from '@/overlay/components';
import { ThreadView } from '@/overlay/views';
import { loadFonts } from '@/overlay/fonts';
import type { ShareActions, ShareRecord } from '@/overlay/share';
import baseCss from '@/overlay/style.css?inline';
import shareCss from '@/overlay/share.css?inline';

const scenarios = ['Conversation', 'Reject first share', 'Shared', 'Share again', 'Guest', 'First name', 'Integration unavailable'];
const page = getPageInfo('https://example.com/pricing')!;
const date = '2026-12-02T10:14:00Z';
const thread: Thread = {
  id: 'local-preview', origin: page.origin, pageKey: page.key, number: 1, status: 'open',
  anchor: { selector: 'button', tag: 'button', label: 'Button: Explore our work', offset: { x: 0.5, y: 0.5 } },
  createdAt: date, updatedAt: date, messages: [
    { id: 'comment', body: 'Is this price right for the team plan? It reads differently on the checkout page.', createdAt: date },
    { id: 'reply', body: 'Checked with finance: it should say per seat.', createdAt: date },
  ],
};
const data = { ...emptyData(), threads: { [thread.id]: thread }, pages: { [page.key]: { ...page, title: 'Pricing' } } };
const demoUrl = 'https://example.invalid/t/local-preview';
function Preview({ scenario }: { scenario: string }) {
  const [name, rename] = useState(scenario === 'Guest' ? '' : scenario === 'First name' ? 'Blob user' : 'Ada Lovelace');
  const [record, setRecord] = useState<ShareRecord>(scenario === 'Shared'
    ? { kind: 'active', url: demoUrl, expiresAt: null, otherReplies: 3 }
    : scenario === 'Share again' ? { kind: 'ended', otherReplies: 3 } : { kind: 'local' });
  const reject = useRef(scenario === 'Reject first share');
  const nextLink = useRef(1);
  const actions: ShareActions = {
    async create(days, include) {
      if (reject.current) { reject.current = false; return 'rejected'; }
      const url = demoUrl + '-' + nextLink.current++;
      setRecord({ kind: 'active', url, expiresAt: days && Date.now()+days*86400000, otherReplies: include ? 3 : 0 });
      return { url };
    },
    async stop() { setRecord({ kind: 'ended', otherReplies: record.kind === 'active' ? record.otherReplies : 0 }); },
    async rename(value) { rename(value); },
  };
  const account = { account: name ? { name } : null, available: true, failed: false, busy: false,
    async signIn() { rename('Ada Lovelace'); }, async signOut() { rename(''); } };
  return <div className="root" data-theme="Light"><Drawer section="activity" account={account} theme="Light" onClose={() => {}} onSection={() => {}}>
    <ThreadView account={account} shareRecord={record} shareActions={scenario === 'Integration unavailable' ? undefined : actions}
      data={data} thread={thread} page={page} located={{ status:'found', elements: [], total: 1, missing: 0 }} loaded drafts={{}} backLabel="Back to activity"
      onBack={() => {}} onShow={() => {}} onReattach={() => {}} onDeleted={() => {}} />
  </Drawer></div>;
}
loadFonts();
const shadow = document.getElementById('mount')!.attachShadow({ mode:'open' });
const style = document.createElement('style');
style.textContent = baseCss + shareCss;
shadow.append(style);
const mount = document.createElement('div');
shadow.append(mount);
const root = createRoot(mount);
const select = document.querySelector('select')!;
for (const scenario of scenarios) select.add(new Option(scenario, scenario));
const render = () => root.render(<Preview key={select.value} scenario={select.value} />);
select.addEventListener('change', render);
render();
