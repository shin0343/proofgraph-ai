import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Activity, ArrowRight, Boxes, Cable, Check, CircleAlert, ClipboardList, Download, FileInput, FileSearch,
  Gauge, GitCompareArrows, Layers3, LayoutDashboard, ListChecks, LoaderCircle, Network, Play, Settings2, ShieldCheck, Trash2, Upload,
} from 'lucide-react';
import type { DecisionRecord } from '../../src/application/service';
import { evidenceRecord, workspace, type Evidence, type Query, type Release, type Workspace } from '../../src/domain';
import type { Finding } from '../../src/engine/types';
import { call, isLocal, type TaskPreview, type ViewState } from './api';
import { Audit, QueryPlan, RetestPlan } from './analysis';
import { EvidenceDetail, Graph, Matrix, Overview } from './evidence';
import { Badge, Empty, Modal, Panel, SourceLink } from './ui';

const tabs = {
  overview: { label: 'Overview', icon: LayoutDashboard },
  matrix: { label: 'Validation matrix', icon: Boxes },
  graph: { label: 'Evidence graph', icon: Network },
  query: { label: 'Query plans', icon: Gauge },
  retest: { label: 'Retest planner', icon: ListChecks },
  audit: { label: 'Decision audit', icon: ClipboardList },
} as const;
type Tab = keyof typeof tabs;
const tabOrder = Object.keys(tabs) as Tab[];
const importLimit = 170_000;
const defaultBudget = 45;

type Dialog =
  | { type: 'workspace' | 'reset' | 'approval' | 'compare' | 'sample' }
  | { type: 'finding'; finding: Finding }
  | { type: 'replace'; dataset: Workspace }
  | { type: 'tasks'; preview: TaskPreview }
  | null;

export function App() {
  const [workspaceState, setWorkspace] = useState<ViewState>();
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [releaseId, setReleaseId] = useState('');
  const [tab, setTab] = useState<Tab>('overview');
  const [active, setActive] = useState<DecisionRecord>();
  const [inspected, setInspected] = useState<DecisionRecord>();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState('Loading workspace…');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [issueKeys, setIssueKeys] = useState<string[]>([]);
  const [baselineId, setBaseline] = useState('');
  const lock = useRef(false);
  const workspaceFile = useRef<HTMLInputElement>(null);
  const evidenceFile = useRef<HTMLInputElement>(null);

  const release = workspaceState?.releases.find(item => item.id === releaseId);
  const latest = active?.release === releaseId ? active : undefined;
  const audited = inspected?.release === releaseId ? inspected : latest;
  const hasSample = evidence.some(item => item.release === releaseId && item.source.identifier === 'Simulated corrective test run');
  const history = workspaceState?.audit.filter(item => item.release === releaseId) ?? [];

  async function setFromServer(state: ViewState, proposedReleaseId?: string) {
    const current = state.releases.find(item => item.id === proposedReleaseId) ?? state.releases[0];
    setEvidence(state.source ? (await call('exportWorkspace', undefined)).evidence : []);
    setWorkspace(state);
    setReleaseId(current?.id ?? '');
    setActive(undefined);
    setInspected(undefined);
    return current;
  }

  async function run(label: string, operation: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(label);
    setError('');
    setNotice('');
    setIssueKeys([]);
    try {
      await operation();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy('');
      lock.current = false;
    }
  }

  useEffect(() => {
    void run('Loading workspace…', async () => {
      await setFromServer(await call('hydrate', undefined));
    });
  }, []);

  function go(next: Tab) {
    setTab(next);
    setInspected(undefined);
    window.scrollTo(0, 0);
  }

  function acceptDecision(decision: DecisionRecord) {
    setActive(decision);
    setInspected(undefined);
    setWorkspace(state => state && { ...state, audit: [decision, ...state.audit.filter(item => item.id !== decision.id)].slice(0, 12) });
  }

  async function verify(selected: Release, retestMinutes = defaultBudget, compareWith?: string) {
    const query: Query = {
      operation: compareWith ? 'COMPARE_RELEASES' : 'VERIFY_RELEASE',
      release: selected.id, ...(compareWith ? { compareWith } : {}),
      budget: { maxRows: 150_000, retestMinutes }, verification: 'independent',
    };
    acceptDecision(await call('verify', query));
  }

  function loadDemo() {
    setDialog(null);
    void run('Setting up the demo…', async () => {
      const next = await setFromServer(await call('loadDemo', undefined));
      go('overview');
      if (next) await verify(next);
    });
  }

  function replace(dataset: Workspace) {
    setDialog(null);
    void run('Importing workspace…', async () => {
      await setFromServer(await call('importWorkspace', { workspace: dataset }));
      go('overview');
      setNotice('Workspace imported. Run verification to check the current evidence.');
    });
  }

  async function upload(event: ChangeEvent<HTMLInputElement>, kind: 'workspace' | 'evidence') {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    await run('Reading JSON…', async () => {
      if (file.size > importLimit) throw new Error('The selected JSON file exceeds the 170 KB import limit.');
      const raw: unknown = JSON.parse(await file.text());
      if (kind === 'workspace') {
        const dataset = workspace.parse(raw);
        if (workspaceState?.source) setDialog({ type: 'replace', dataset });
        else {
          await setFromServer(await call('importWorkspace', { workspace: dataset }));
          go('overview');
          setNotice('Workspace imported. Run verification to check the current evidence.');
        }
      } else {
        const rows = Array.isArray(raw) ? raw : (raw as { evidence?: unknown } | null)?.evidence;
        if (!Array.isArray(rows) || rows.length === 0 || rows.length > 800) throw new Error('Choose a JSON array of 1 to 800 evidence records.');
        const records = rows.map(item => evidenceRecord.parse(item));
        await setFromServer(await call('importEvidence', { evidence: records }), releaseId);
        setNotice('Evidence imported. Run verification to evaluate the updated snapshot.');
      }
    });
  }

  function importSample() {
    if (!release) return;
    setDialog(null);
    void run('Applying sample evidence…', async () => {
      await setFromServer(await call('applyDemoCorrection', { release: release.id }), release.id);
      go('overview');
      await verify(release);
      setNotice('Sample retest evidence applied and evaluated.');
    });
  }

  function openImport(kind: 'workspace' | 'evidence') {
    setDialog(null);
    (kind === 'workspace' ? workspaceFile : evidenceFile).current?.click();
  }

  function downloadWorkspace() {
    void run('Exporting workspace…', async () => {
      const dataset = await call('exportWorkspace', undefined);
      const url = URL.createObjectURL(new Blob([JSON.stringify(dataset, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'proofgraph-workspace.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setDialog(null);
      setNotice('Workspace export prepared.');
    });
  }

  function approve() {
    if (!audited) return;
    setDialog(null);
    void run('Recording approval…', async () => {
      const approved = await call('approveDecision', { decisionId: audited.id });
      if (latest?.id === approved.id) setActive(approved);
      setInspected(approved);
      setWorkspace(state => state && { ...state, audit: state.audit.map(item => item.id === approved.id ? approved : item) });
      setNotice('Human approval recorded in the decision audit.');
    });
  }

  function acceptTaskPreview() {
    if (!latest) return;
    setDialog(null);
    void run('Creating Jira work items…', async () => {
      const result = await call('createTasks', { decisionId: latest.id, confirm: true });
      setIssueKeys(result.issueKeys);
      setNotice('Jira retest tasks are available.');
    });
  }

  function compare() {
    if (!release || !baselineId) return;
    setDialog(null);
    void run('Comparing releases…', async () => {
      await verify(release, defaultBudget, baselineId);
      go('audit');
    });
  }

  const isBusy = busy.length > 0;
  const sourceLabel = workspaceState?.source === 'demo' ? 'Demo fixtures' : workspaceState?.source === 'upload' ? 'Imported workspace' : isLocal ? 'Local preview' : 'Jira workspace';
  const contentTitle = release?.name ?? 'Release assurance';

  return <div className="shell">
    <a href="#workspace-content" className="skip-link">Skip to workspace</a>
    <aside className="sidebar" aria-label="ProofGraph app">
      <div className="brand"><img src={`${import.meta.env.BASE_URL}proofgraph.svg`} alt="" /><strong>ProofGraph<span> AI</span></strong></div>
      <div className="rail-content">
        <p className="nav-group">Release workspace</p>
        <nav aria-label="Workspace views">{tabOrder.map(key => {
          const { label, icon: Icon } = tabs[key];
          return <button key={key} className="nav-link" aria-current={tab === key ? 'page' : undefined}
            onClick={() => go(key)} disabled={!release || isBusy}>
            <Icon size={17} aria-hidden="true" /><span>{label}</span>
          </button>;
        })}</nav>
      </div>
      <div className="rail-footer">
        <div className="rail-source"><div className="rail-source-icon"><Cable size={15} aria-hidden="true" /></div>
          <div><strong>{sourceLabel}</strong><span>{isLocal ? 'Local engine preview' : 'Forge environment'}</span></div>
        </div>
        <button className="nav-link" onClick={() => setDialog({ type: 'workspace' })} disabled={isBusy}>
          <Settings2 size={17} aria-hidden="true" /> <span>Workspace settings</span>
        </button>
      </div>
    </aside>
    <div className="site">
      <header className="site-header">
        <div className="breadcrumb"><Layers3 size={17} aria-hidden="true" /><span>Release assurance</span><span className="separator">/</span><strong>{release ? tabs[tab].label : 'Get started'}</strong></div>
        <span className="source-badge"><span className={workspaceState?.source === 'demo' ? 'demo-dot' : ''} />{sourceLabel}</span>
      </header>

      <main id="workspace-content" tabIndex={-1} aria-busy={isBusy}>
        <div className="workspace-header">
          <div><h1>{contentTitle}</h1>{release && <p className="page-subtitle">{release.targets.length} target profiles <span aria-hidden="true">·</span> {release.rules.length} policy checks
            {release.jiraIssue && <> <span aria-hidden="true">·</span> {release.jiraIssue}</>}</p>}</div>
          {release && <div className="header-actions">
            {workspaceState && workspaceState.releases.length > 1 && <select className="select release-select" aria-label="Release candidate" value={release.id}
              disabled={isBusy} onChange={event => { setReleaseId(event.target.value); setActive(undefined); setInspected(undefined); setNotice(''); setError(''); setIssueKeys([]); }}>
              {workspaceState.releases.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>}
            <button className="button primary" onClick={() => void run('Running verification…', async () => await verify(release))} disabled={isBusy}>
              {isBusy ? <LoaderCircle className="spin" size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
              Run verification
            </button>
          </div>}
        </div>
        <div aria-live="polite" className="sr-only">{busy}</div>
        {error && <div className="message error" role="alert"><CircleAlert size={18} aria-hidden="true" /> {error}</div>}
        {notice && <div className="message success" role="status"><Check size={18} aria-hidden="true" /> {notice}</div>}
        {issueKeys.length > 0 && <ul className="jira-links" aria-label="Retest work items">
          {issueKeys.map(key => <li key={key}><SourceLink reference={key} source="Jira" /></li>)}
        </ul>}
        {!workspaceState ? isBusy ? <div className="loading"><LoaderCircle className="spin" size={24} aria-hidden="true" /> {busy}</div>
          : <Empty title="Workspace could not load"><button className="button" onClick={() => void run('Loading workspace…', async () => { await setFromServer(await call('hydrate', undefined)); })}>Retry loading workspace</button></Empty>
          : !release ? <Onboarding busy={isBusy} onDemo={loadDemo} onImport={() => openImport('workspace')} />
          : <>
            {tab === 'audit' ? <Audit release={release} decision={audited} history={history} busy={isBusy}
              onApproval={() => setDialog({ type: 'approval' })} onInspect={setInspected} />
              : latest ? <>
                {tab === 'overview' && <Overview release={release} decision={latest} onFinding={finding => setDialog({ type: 'finding', finding })}
                  onMatrix={() => go('matrix')} onRetest={() => go('retest')} onAudit={() => go('audit')} onGraph={() => go('graph')} />}
                {tab === 'matrix' && <Matrix key={release.id} release={release} findings={latest.findings} onFinding={finding => setDialog({ type: 'finding', finding })} />}
                {tab === 'graph' && <Graph key={release.id} release={release} decision={latest} evidence={evidence} onFinding={finding => setDialog({ type: 'finding', finding })} />}
                {tab === 'query' && <QueryPlan decision={latest} />}
                {tab === 'retest' && <RetestPlan key={release.id} release={release} decision={latest} busy={isBusy}
                  onRecalculate={minutes => void run('Recalculating the retest plan…', async () => await verify(release, minutes))}
                  onPreview={() => void run('Preparing Jira task preview…', async () => setDialog({ type: 'tasks', preview: await call('previewTasks', { decisionId: latest.id }) }))}
                  onDemo={workspaceState.source === 'demo' && release.id === 'vision-2.4' && !hasSample ? () => setDialog({ type: 'sample' }) : undefined}
                  onImport={() => openImport('evidence')} />}
              </> : <Panel title={tabs[tab].label}><Empty title={isBusy ? busy : 'Run a fresh verification'}>
                {isBusy ? 'Checking the evidence snapshot.' : 'Evaluate the current evidence snapshot to see a release decision.'}
              </Empty></Panel>}
            {tab === 'overview' && <div className="workspace-tools">
              {workspaceState.releases.length > 1 && <button className="button" disabled={isBusy} onClick={() => {
                setBaseline(workspaceState.releases.find(item => item.id !== release.id)?.id ?? '');
                setDialog({ type: 'compare' }); }}><GitCompareArrows size={16} aria-hidden="true" /> Compare releases</button>}
              <button className="button" disabled={isBusy} onClick={() => openImport('evidence')}><Upload size={16} aria-hidden="true" /> Import evidence</button>
            </div>}
            <footer className="workspace-footer">
              <span>{latest && <><ShieldCheck size={15} aria-hidden="true" /> Snapshot <code title={latest.snapshot}>{latest.snapshot.slice(0, 12)}</code></>}</span>
              <span>{workspaceState.evidenceCount} evidence records in this workspace</span></footer>
          </>}
      </main>
    </div>

    <input ref={workspaceFile} type="file" accept=".json,application/json" aria-label="Workspace JSON file" hidden onChange={event => void upload(event, 'workspace')} />
    <input ref={evidenceFile} type="file" accept=".json,application/json" aria-label="Evidence JSON file" hidden onChange={event => void upload(event, 'evidence')} />
    {dialog?.type === 'finding' && release && <Modal title={dialog.finding.name} onClose={() => setDialog(null)}>
      <EvidenceDetail release={release} finding={dialog.finding} evidence={evidence} /></Modal>}
    {dialog?.type === 'workspace' && <Modal title="Workspace settings" onClose={() => setDialog(null)}>
      <p className="modal-copy">Manage the evidence and decision history in this workspace.</p>
      <div className="settings-actions">
        <button className="button" onClick={() => openImport('workspace')}><FileInput size={16} aria-hidden="true" /> Import workspace JSON</button>
        {workspaceState?.source && <button className="button" onClick={downloadWorkspace}><Download size={16} aria-hidden="true" /> Export workspace JSON</button>}
        {workspaceState?.source && <button className="button danger" onClick={() => setDialog({ type: 'reset' })}><Trash2 size={16} aria-hidden="true" /> Reset workspace</button>}
      </div>
    </Modal>}
    {dialog?.type === 'reset' && <Modal title="Reset this workspace?" onClose={() => setDialog(null)}>
      <p className="modal-copy">This removes its release evidence and decision history. Any existing Jira work items stay in Jira.</p>
      <Confirm label="Reset workspace" danger onCancel={() => setDialog(null)} onConfirm={() => {
        setDialog(null);
        void run('Resetting workspace…', async () => { await setFromServer(await call('reset', undefined)); go('overview'); });
      }} />
    </Modal>}
    {dialog?.type === 'replace' && <Modal title="Replace this workspace?" onClose={() => setDialog(null)}>
      <p className="modal-copy">The import replaces all release definitions, evidence, and decision history in this workspace. Export the current workspace first if you need a copy of its evidence.</p>
      <Confirm label="Replace workspace" danger onCancel={() => setDialog(null)} onConfirm={() => replace(dialog.dataset)} />
    </Modal>}
    {dialog?.type === 'sample' && <Modal title="Apply sample retest evidence?" onClose={() => setDialog(null)}>
      <p className="modal-copy">Import simulated corrective observations and verify the release again. This updates only the demo workspace.</p>
      <Confirm label="Apply and verify" onCancel={() => setDialog(null)} onConfirm={importSample} />
    </Modal>}
    {dialog?.type === 'approval' && audited && <Modal title="Record human approval?" onClose={() => setDialog(null)}>
      <div className="approval-context"><Badge state={audited.readiness} /><code>{audited.id}</code></div>
      <p className="modal-copy">The app checks the evidence snapshot again before it records approval in the audit.</p>
      <Confirm label="Record approval" onCancel={() => setDialog(null)} onConfirm={approve} />
    </Modal>}
    {dialog?.type === 'compare' && release && <Modal title="Compare releases" onClose={() => setDialog(null)}>
      <p className="modal-copy">Compare {release.name} with a baseline to see changed target artifacts and policy outcomes.</p>
      <label className="field-label" htmlFor="baseline">Baseline release</label>
      <select className="select" id="baseline" value={baselineId} onChange={event => setBaseline(event.target.value)}>
        {workspaceState?.releases.filter(item => item.id !== release.id).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <Confirm label="Run comparison" onCancel={() => setDialog(null)} onConfirm={compare} />
    </Modal>}
    {dialog?.type === 'tasks' && <Modal title="Preview Jira tasks" onClose={() => setDialog(null)}>
      <ul className="plain-list task-preview">{dialog.preview.tests.map(task => <li key={task.id}><ListChecks size={18} aria-hidden="true" /><strong>{task.name}</strong><span>{task.minutes} min</span></li>)}</ul>
      {dialog.preview.available ? <><p className="modal-copy">Create these tasks in the Jira project linked to the release. The latest evidence snapshot will be checked again.</p>
        <Confirm label="Create Jira tasks" onCancel={() => setDialog(null)} onConfirm={acceptTaskPreview} /></>
        : <><p className="modal-copy">{dialog.preview.reason ?? 'Creating tasks is unavailable.'}</p>
          <div className="modal-actions"><button className="button" onClick={() => setDialog(null)}>Close preview</button></div></>}
    </Modal>}
  </div>;
}

function Onboarding({ busy, onDemo, onImport }: { busy: boolean; onDemo: () => void; onImport: () => void }) {
  return <div className="onboarding">
    <section className="welcome">
      <div className="welcome-copy">
        <div className="welcome-icon"><ShieldCheck size={25} aria-hidden="true" /></div>
        <h2>Every release.<br />Every decision. Proven.</h2>
        <p>Check that the right model, firmware and runtime meet policy on every deployment target.</p>
        <div className="action-group">
          <button className="button primary" disabled={busy} onClick={onDemo}>Open demo workspace <ArrowRight size={16} aria-hidden="true" /></button>
          <button className="button" disabled={busy} onClick={onImport}><Upload size={16} aria-hidden="true" /> Import workspace JSON</button>
        </div>
      </div>
      <div className="welcome-flow" aria-hidden="true">
        <div><Layers3 size={22} /><strong>Release artifacts</strong><span>Model, firmware, runtime</span></div>
        <div><Activity size={22} /><strong>Device evidence</strong><span>Versioned measurements</span></div>
        <div><FileSearch size={22} /><strong>Policy decision</strong><span>Verified with a reference evaluator</span></div>
      </div>
    </section>
  </div>;
}

function Confirm({ label, danger, onConfirm, onCancel }: { label: string; danger?: boolean; onConfirm: () => void; onCancel: () => void }) {
  return <div className="modal-actions"><button className="button" onClick={onCancel}>Cancel</button>
    <button className={`button ${danger ? 'danger-filled' : 'primary'}`} onClick={onConfirm}>{label}</button></div>;
}

function errorMessage(cause: unknown) {
  if (cause instanceof SyntaxError) return 'This file is not valid JSON. Export it again and retry.';
  if (cause instanceof Error && cause.name === 'ZodError') return 'This JSON does not match the ProofGraph schema. Check the example workspace and required fields.';
  const message = cause instanceof Error ? cause.message : '';
  const allowed = [
    'The selected JSON file exceeds', 'Choose a JSON array', 'Workspace payload exceeds', 'Evidence integrity check failed',
    'An evidence identifier already belongs', 'The query contains an unknown', 'This decision exceeds', 'A prior Jira attempt',
    'Conditions changed.', 'The retest plan changed.', 'Workspace changed.', 'Decision is unavailable',
  ];
  if (allowed.some(prefix => message.startsWith(prefix))) return message.slice(0, 240);
  return 'ProofGraph could not complete the request. Retry, or check your Jira access and workspace configuration.';
}
