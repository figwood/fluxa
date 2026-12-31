import { useMemo, useRef, useState } from 'react';
import { apiRequest } from './api';

export interface WorkflowStatusItem {
  id: string;
  statusKey: string;
  name: string;
  category: string;
  posX: number;
  posY: number;
  onEnterActions?: Array<Record<string, unknown>>;
}

export interface WorkflowTransitionItem {
  id: string;
  transitionKey: string;
  name: string;
  fromStatusKey: string;
  toStatusKey: string;
  requiredPermission: string;
  guardRule: Record<string, unknown> | null;
  actions?: Array<Record<string, unknown>>;
}

export interface ConflictRulesConfig {
  noDuplicateServices: boolean;
  noVersionDowngrade: boolean;
  blockOnEarlierPendingRelease: boolean;
  terminalStatuses: string[];
}

export interface WorkflowData {
  id: string;
  name: string;
  description: string;
  startStatusKey: string;
  conflictRules?: Partial<ConflictRulesConfig>;
  statuses: WorkflowStatusItem[];
  transitions: WorkflowTransitionItem[];
}

const NODE_W = 176;
const NODE_H = 64;
const COL_GAP = 256;
const ROW_GAP = 128;
const PAD_X = 96;
const PAD_TOP = 92; // space for START dot + arrow
const PAD_BOTTOM = 64;

function computeTopDownLayout(workflow: WorkflowData): Record<string, { x: number; y: number }> {
  const byKey = new Map(workflow.statuses.map((s) => [s.statusKey, s]));
  const adj = new Map<string, string[]>();
  for (const s of workflow.statuses) adj.set(s.statusKey, []);
  for (const tr of workflow.transitions) {
    const froms = tr.fromStatusKey.split(',').map((k) => k.trim()).filter(Boolean);
    for (const f of froms) {
      if (byKey.has(f) && byKey.has(tr.toStatusKey)) {
        const list = adj.get(f)!;
        if (!list.includes(tr.toStatusKey)) list.push(tr.toStatusKey);
      }
    }
  }

  // BFS depth from startStatusKey
  const level = new Map<string, number>();
  const queue: string[] = [];
  if (byKey.has(workflow.startStatusKey)) {
    level.set(workflow.startStatusKey, 0);
    queue.push(workflow.startStatusKey);
  }
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const curLvl = level.get(cur)!;
    for (const nxt of adj.get(cur) ?? []) {
      const nxtStatus = byKey.get(nxt)!;
      // Keep failed/branch statuses close to their source instead of pushing them deep
      if (nxtStatus.category === 'failed' && !level.has(nxt)) {
        level.set(nxt, curLvl);
        continue;
      }
      if (!level.has(nxt)) {
        level.set(nxt, curLvl + 1);
        queue.push(nxt);
      }
    }
  }

  // Assign any disconnected nodes
  let maxLvl = Math.max(0, ...Array.from(level.values()));
  for (const s of workflow.statuses) {
    if (!level.has(s.statusKey)) {
      maxLvl += 1;
      level.set(s.statusKey, maxLvl);
    }
  }

  // Group into rows by level, ordering primary spine nodes first (col 0) and failed/side nodes to the right
  const rows = new Map<number, WorkflowStatusItem[]>();
  for (const s of workflow.statuses) {
    const lvl = level.get(s.statusKey) ?? 0;
    const arr = rows.get(lvl) ?? [];
    arr.push(s);
    rows.set(lvl, arr);
  }

  const positions: Record<string, { x: number; y: number }> = {};
  for (const [lvl, list] of rows.entries()) {
    list.sort((a, b) => {
      const aSide = a.category === 'failed' ? 1 : 0;
      const bSide = b.category === 'failed' ? 1 : 0;
      return aSide - bSide;
    });
    list.forEach((s, colIdx) => {
      positions[s.id] = {
        x: colIdx * COL_GAP + 60,
        y: lvl * ROW_GAP,
      };
    });
  }

  return positions;
}

function isLegacyHorizontalLayout(statuses: WorkflowStatusItem[]): boolean {
  if (statuses.length < 3) return false;
  const xs = statuses.map((s) => s.posX);
  const ys = statuses.map((s) => s.posY);
  const spanX = Math.max(...xs) - Math.min(...xs);
  const spanY = Math.max(...ys) - Math.min(...ys);
  return spanX > 300 && spanY < 220;
}

interface Props {
  workflow: WorkflowData;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, error?: boolean) => void;
}

export function WorkflowEditor({ workflow, onRefresh, onNotify }: Props) {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [showLabels, setShowLabels] = useState(true);
  const [localPositions, setLocalPositions] = useState<Record<string, { x: number; y: number }>>({});
  const dragRef = useRef<{ id: string; startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);

  const [showAddStatus, setShowAddStatus] = useState(false);
  const [newStatus, setNewStatus] = useState({ statusKey: '', name: '', category: 'in_progress', onEnterActionsText: '' });

  const [showAddTransition, setShowAddTransition] = useState(false);
  const [newTr, setNewTr] = useState({
    transitionKey: '',
    name: '',
    fromStatusKey: workflow.startStatusKey,
    toStatusKey: workflow.statuses[1]?.statusKey ?? workflow.startStatusKey,
    requiredPermission: 'release:approve',
    guardRuleText: '',
    actionsText: '',
  });

  const [editNodeName, setEditNodeName] = useState('');
  const [editNodeCat, setEditNodeCat] = useState('in_progress');
  const [editNodeActionsText, setEditNodeActionsText] = useState('');
  const [editEdge, setEditEdge] = useState<{
    name: string;
    fromStatusKey: string;
    toStatusKey: string;
    requiredPermission: string;
    guardRuleText: string;
    actionsText: string;
  } | null>(null);

  const initialConflict: ConflictRulesConfig = {
    noDuplicateServices: workflow.conflictRules?.noDuplicateServices ?? true,
    noVersionDowngrade: workflow.conflictRules?.noVersionDowngrade ?? true,
    blockOnEarlierPendingRelease: workflow.conflictRules?.blockOnEarlierPendingRelease ?? true,
    terminalStatuses: workflow.conflictRules?.terminalStatuses ?? ['released', 'rolled_back', 'rejected'],
  };
  const [showConflictEditor, setShowConflictEditor] = useState(false);
  const [conflictJsonText, setConflictJsonText] = useState(JSON.stringify(initialConflict, null, 2));

  function updateConflictField<K extends keyof ConflictRulesConfig>(key: K, value: ConflictRulesConfig[K]) {
    let current = initialConflict;
    try {
      current = { ...initialConflict, ...(JSON.parse(conflictJsonText) as Partial<ConflictRulesConfig>) };
    } catch {
      // fall back to initialConflict
    }
    const next = { ...current, [key]: value };
    setConflictJsonText(JSON.stringify(next, null, 2));
  }

  async function handleSaveConflictRules() {
    try {
      const parsed = JSON.parse(conflictJsonText) as Partial<ConflictRulesConfig>;
      await apiRequest(`/api/workflows/${workflow.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ conflictRules: parsed }),
      });
      await onRefresh();
      onNotify('Saved conflict check rules');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Invalid conflict rules JSON', true);
    }
  }

  const autoPositions = useMemo(() => computeTopDownLayout(workflow), [workflow]);
  const useAutoFallback = useMemo(() => isLegacyHorizontalLayout(workflow.statuses), [workflow.statuses]);

  const getPos = (s: WorkflowStatusItem) => {
    const local = localPositions[s.id];
    if (local) return local;
    if (useAutoFallback) return autoPositions[s.id] ?? { x: 60, y: 0 };
    return { x: s.posX, y: s.posY };
  };

  // Normalize coordinates onto the canvas with padding
  const rawList = workflow.statuses.map((s) => ({ s, p: getPos(s) }));
  const minX = Math.min(0, ...rawList.map((item) => item.p.x));
  const minY = Math.min(0, ...rawList.map((item) => item.p.y));

  const posMap = new Map<string, { x: number; y: number; status: WorkflowStatusItem }>();
  let maxRight = 560;
  let maxBottom = 380;
  for (const { s, p } of rawList) {
    const cx = p.x - minX + PAD_X;
    const cy = p.y - minY + PAD_TOP;
    posMap.set(s.statusKey, { x: cx, y: cy, status: s });
    maxRight = Math.max(maxRight, cx + NODE_W + 130);
    maxBottom = Math.max(maxBottom, cy + NODE_H + PAD_BOTTOM);
  }

  function selectNode(s: WorkflowStatusItem) {
    setSelectedEdgeId(null);
    setEditEdge(null);
    setSelectedNodeId(s.id);
    setEditNodeName(s.name);
    setEditNodeCat(s.category);
    setEditNodeActionsText(
      s.onEnterActions && s.onEnterActions.length > 0 ? JSON.stringify(s.onEnterActions, null, 2) : '',
    );
  }

  function selectEdge(t: WorkflowTransitionItem) {
    setSelectedNodeId(null);
    setSelectedEdgeId(t.id);
    setEditEdge({
      name: t.name,
      fromStatusKey: t.fromStatusKey,
      toStatusKey: t.toStatusKey,
      requiredPermission: t.requiredPermission,
      guardRuleText: t.guardRule ? JSON.stringify(t.guardRule, null, 2) : '',
      actionsText: t.actions && t.actions.length > 0 ? JSON.stringify(t.actions, null, 2) : '',
    });
  }

  async function handleAutoLayout() {
    const layout = computeTopDownLayout(workflow);
    setLocalPositions(layout);
    try {
      await Promise.all(
        workflow.statuses.map((s) => {
          const p = layout[s.id];
          if (!p) return Promise.resolve();
          return apiRequest(`/api/workflows/${workflow.id}/statuses/${s.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ posX: p.x, posY: p.y }),
          });
        }),
      );
      await onRefresh();
      onNotify('Auto-arranged workflow top to bottom');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save layout', true);
    }
  }

  function handleNodePointerDown(e: React.PointerEvent, s: WorkflowStatusItem) {
    e.stopPropagation();
    const p = getPos(s);
    dragRef.current = { id: s.id, startX: e.clientX, startY: e.clientY, origX: p.x, origY: p.y, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function handleNodePointerMove(e: React.PointerEvent) {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) drag.moved = true;
    const x = Math.max(0, Math.round(drag.origX + dx));
    const y = Math.max(0, Math.round(drag.origY + dy));
    setLocalPositions((prev) => ({ ...prev, [drag.id]: { x, y } }));
  }

  async function handleNodePointerUp(_e: React.PointerEvent, s: WorkflowStatusItem) {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    if (!drag.moved) {
      selectNode(s);
      return;
    }
    const finalPos = localPositions[s.id];
    if (!finalPos) return;
    try {
      await apiRequest(`/api/workflows/${workflow.id}/statuses/${s.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ posX: finalPos.x, posY: finalPos.y }),
      });
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save position', true);
    }
  }

  function parseActionsJson(text: string, label: string): unknown[] | null {
    const trimmed = text.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (!Array.isArray(parsed)) {
        onNotify(`${label} must be a JSON array`, true);
        return null;
      }
      return parsed;
    } catch {
      onNotify(`${label} must be valid JSON`, true);
      return null;
    }
  }

  async function handleSaveNode() {
    if (!selectedNodeId) return;
    const onEnterActions = parseActionsJson(editNodeActionsText, 'On-enter actions');
    if (onEnterActions === null) return;
    try {
      await apiRequest(`/api/workflows/${workflow.id}/statuses/${selectedNodeId}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: editNodeName, category: editNodeCat, onEnterActions }),
      });
      await onRefresh();
      onNotify('Status updated');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Update failed', true);
    }
  }

  async function handleDeleteNode(id: string) {
    try {
      await apiRequest(`/api/workflows/${workflow.id}/statuses/${id}`, { method: 'DELETE' });
      setSelectedNodeId(null);
      await onRefresh();
      onNotify('Status removed');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed', true);
    }
  }

  async function handleSaveEdge() {
    if (!selectedEdgeId || !editEdge) return;
    let guardRule: unknown = null;
    if (editEdge.guardRuleText.trim()) {
      try {
        guardRule = JSON.parse(editEdge.guardRuleText);
      } catch {
        onNotify('Guard rule must be valid JSON', true);
        return;
      }
    }
    const actions = parseActionsJson(editEdge.actionsText, 'Transition actions');
    if (actions === null) return;
    try {
      await apiRequest(`/api/workflows/${workflow.id}/transitions/${selectedEdgeId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editEdge.name,
          fromStatusKey: editEdge.fromStatusKey,
          toStatusKey: editEdge.toStatusKey,
          requiredPermission: editEdge.requiredPermission,
          guardRule,
          actions,
        }),
      });
      await onRefresh();
      onNotify('Transition updated');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Update failed', true);
    }
  }

  async function handleDeleteEdge(id: string) {
    try {
      await apiRequest(`/api/workflows/${workflow.id}/transitions/${id}`, { method: 'DELETE' });
      setSelectedEdgeId(null);
      setEditEdge(null);
      await onRefresh();
      onNotify('Transition removed');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed', true);
    }
  }

  async function handleAddStatus(e: React.FormEvent) {
    e.preventDefault();
    const onEnterActions = parseActionsJson(newStatus.onEnterActionsText, 'On-enter actions');
    if (onEnterActions === null) return;
    try {
      await apiRequest(`/api/workflows/${workflow.id}/statuses`, {
        method: 'POST',
        body: JSON.stringify({
          statusKey: newStatus.statusKey,
          name: newStatus.name,
          category: newStatus.category,
          onEnterActions,
          posX: 60,
          posY: workflow.statuses.length * 90,
        }),
      });
      setNewStatus({ statusKey: '', name: '', category: 'in_progress', onEnterActionsText: '' });
      setShowAddStatus(false);
      await onRefresh();
      onNotify('Status added');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add status', true);
    }
  }

  async function handleAddTransition(e: React.FormEvent) {
    e.preventDefault();
    let guardRule: unknown = null;
    if (newTr.guardRuleText.trim()) {
      try {
        guardRule = JSON.parse(newTr.guardRuleText);
      } catch {
        onNotify('Guard rule must be valid JSON', true);
        return;
      }
    }
    const actions = parseActionsJson(newTr.actionsText, 'Transition actions');
    if (actions === null) return;
    try {
      await apiRequest(`/api/workflows/${workflow.id}/transitions`, {
        method: 'POST',
        body: JSON.stringify({
          transitionKey: newTr.transitionKey,
          name: newTr.name,
          fromStatusKey: newTr.fromStatusKey,
          toStatusKey: newTr.toStatusKey,
          requiredPermission: newTr.requiredPermission,
          guardRule,
          actions,
          displayOrder: workflow.transitions.length + 1,
        }),
      });
      setNewTr({ ...newTr, transitionKey: '', name: '', guardRuleText: '', actionsText: '' });
      setShowAddTransition(false);
      await onRefresh();
      onNotify('Transition added');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add transition', true);
    }
  }

  // Smart top-to-bottom SVG edge routing (Jira style)
  const edges: Array<{
    key: string;
    tr: WorkflowTransitionItem;
    fromKey: string;
    toKey: string;
    d: string;
    lx: number;
    ly: number;
  }> = [];

  for (const tr of workflow.transitions) {
    const to = posMap.get(tr.toStatusKey);
    if (!to) continue;
    const fromKeys = tr.fromStatusKey
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);

    fromKeys.forEach((fk, fIdx) => {
      const from = posMap.get(fk);
      if (!from) return;

      const fCx = from.x + NODE_W / 2;
      const fCy = from.y + NODE_H / 2;
      const tCx = to.x + NODE_W / 2;
      const tCy = to.y + NODE_H / 2;
      const sameRow = Math.abs(from.y - to.y) < 36;
      const sameCol = Math.abs(from.x - to.x) < 40;
      const goingDown = to.y > from.y + 36;
      const goingUp = to.y < from.y - 36;

      let d: string;
      let lx: number;
      let ly: number;

      if (goingDown && sameCol) {
        // Straight vertical spine arrow: bottom-center -> top-center
        const sx = fCx;
        const sy = from.y + NODE_H;
        const tx = tCx;
        const ty = to.y;
        d = `M ${sx} ${sy} L ${tx} ${ty}`;
        lx = (sx + tx) / 2;
        ly = (sy + ty) / 2;
      } else if (sameRow) {
        // Horizontal side-branch arrow: right -> left (or left -> right)
        if (to.x > from.x) {
          const sx = from.x + NODE_W;
          const sy = fCy;
          const tx = to.x;
          const ty = tCy;
          d = `M ${sx} ${sy} L ${tx} ${ty}`;
          lx = (sx + tx) / 2;
          ly = sy - 14;
        } else {
          const sx = from.x;
          const sy = fCy;
          const tx = to.x + NODE_W;
          const ty = tCy;
          d = `M ${sx} ${sy} L ${tx} ${ty}`;
          lx = (sx + tx) / 2;
          ly = sy - 14;
        }
      } else if (goingDown) {
        // Diagonal downward arrow to side branch (e.g. Deploying -> Rolled Back)
        const sx = to.x > from.x ? from.x + NODE_W : from.x;
        const sy = fCy;
        const tx = to.x > from.x ? to.x : to.x + NODE_W;
        const ty = tCy;
        const midX = (sx + tx) / 2;
        d = `M ${sx} ${sy} C ${midX} ${sy}, ${midX} ${ty}, ${tx} ${ty}`;
        lx = midX;
        ly = (sy + ty) / 2;
      } else if (goingUp) {
        // Upward return/loopback arrow: route via outer right or left channel
        const routeRight = from.x >= to.x;
        const laneOffset = 58 + (fIdx % 3) * 18;
        if (routeRight) {
          const sx = from.x + NODE_W;
          const sy = fCy;
          const tx = to.x + NODE_W;
          const ty = tCy + 10;
          const laneX = Math.max(sx, tx) + laneOffset;
          d = `M ${sx} ${sy} C ${laneX} ${sy}, ${laneX} ${ty}, ${tx} ${ty}`;
          lx = laneX - 4;
          ly = (sy + ty) / 2;
        } else {
          const sx = from.x;
          const sy = fCy;
          const tx = to.x;
          const ty = tCy + 10;
          const laneX = Math.min(sx, tx) - laneOffset;
          d = `M ${sx} ${sy} C ${laneX} ${sy}, ${laneX} ${ty}, ${tx} ${ty}`;
          lx = laneX + 4;
          ly = (sy + ty) / 2;
        }
      } else {
        const sx = fCx;
        const sy = from.y + NODE_H;
        const tx = tCx;
        const ty = to.y;
        const cy = (sy + ty) / 2;
        d = `M ${sx} ${sy} C ${sx} ${cy}, ${tx} ${cy}, ${tx} ${ty}`;
        lx = (sx + tx) / 2;
        ly = cy;
      }

      edges.push({ key: `${tr.id}-${fk}-${fIdx}`, tr, fromKey: fk, toKey: tr.toStatusKey, d, lx, ly });
    });
  }

  const selectedNode = workflow.statuses.find((s) => s.id === selectedNodeId) ?? null;
  const selectedEdge = workflow.transitions.find((t) => t.id === selectedEdgeId) ?? null;
  const startPos = posMap.get(workflow.startStatusKey);

  const hasSelection = Boolean(selectedNode || selectedEdge);
  const isEdgeRelated = (edge: (typeof edges)[number]) => {
    if (selectedEdge) return edge.tr.id === selectedEdge.id;
    if (selectedNode) return edge.fromKey === selectedNode.statusKey || edge.toKey === selectedNode.statusKey;
    return false;
  };
  const isNodeRelated = (s: WorkflowStatusItem) => {
    if (selectedNode) {
      if (s.id === selectedNode.id) return true;
      return edges.some(
        (e) =>
          (e.fromKey === selectedNode.statusKey && e.toKey === s.statusKey) ||
          (e.toKey === selectedNode.statusKey && e.fromKey === s.statusKey),
      );
    }
    if (selectedEdge) {
      return edges.some((e) => e.tr.id === selectedEdge.id && (e.fromKey === s.statusKey || e.toKey === s.statusKey));
    }
    return false;
  };

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h2 className="card-title">{workflow.name}</h2>
          <div className="muted">{workflow.description}</div>
        </div>
        <div className="row">
          <label className="row muted" style={{ cursor: 'pointer', marginRight: 6 }}>
            <input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} />
            <span>Show transition labels</span>
          </label>
          <button type="button" className="btn btn-sm" onClick={() => setShowConflictEditor((v) => !v)}>
            {showConflictEditor ? 'Hide Conflict Rules' : 'Conflict Rules'}
          </button>
          <button type="button" className="btn btn-sm" onClick={handleAutoLayout}>Auto Layout</button>
          <button type="button" className="btn btn-sm" onClick={() => setShowAddStatus(true)}>+ Add Status</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowAddTransition(true)}>+ Add Transition</button>
        </div>
      </div>

      <div className="flowchart-wrap">
        <div
          className="flowchart-canvas"
          style={{ width: maxRight, height: maxBottom }}
          onClick={() => {
            setSelectedNodeId(null);
            setSelectedEdgeId(null);
            setEditEdge(null);
          }}
        >
          <svg className="flowchart-svg" width={maxRight} height={maxBottom}>
            <defs>
              <marker id={`arrow-${workflow.id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#64748b" />
              </marker>
              <marker id={`arrow-hl-${workflow.id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#0052cc" />
              </marker>
            </defs>

            {startPos && (
              <line
                x1={startPos.x + NODE_W / 2}
                y1={startPos.y - 44}
                x2={startPos.x + NODE_W / 2}
                y2={startPos.y - 2}
                className="flowchart-edge"
                markerEnd={`url(#arrow-${workflow.id})`}
              />
            )}

            {edges.map((edge) => {
              const related = isEdgeRelated(edge);
              const cls = [
                'flowchart-edge',
                selectedEdgeId === edge.tr.id ? 'selected' : '',
                hasSelection ? (related ? 'highlighted' : 'dimmed') : '',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <path
                  key={edge.key}
                  d={edge.d}
                  className={cls}
                  markerEnd={`url(#${related ? `arrow-hl-${workflow.id}` : `arrow-${workflow.id}`})`}
                  onClick={(e) => {
                    e.stopPropagation();
                    selectEdge(edge.tr);
                  }}
                />
              );
            })}
          </svg>

          {startPos && (
            <>
              <div className="flow-start-label" style={{ left: startPos.x + NODE_W / 2, top: startPos.y - 60 }}>
                START
              </div>
              <div className="flow-start-dot" style={{ left: startPos.x + NODE_W / 2, top: startPos.y - 44 }} />
            </>
          )}

          {showLabels &&
            edges.map((edge) => {
              const related = isEdgeRelated(edge);
              const cls = [
                'flowchart-edge-label',
                selectedEdgeId === edge.tr.id ? 'selected' : '',
                hasSelection ? (related ? 'highlighted' : 'dimmed') : '',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <button
                  key={`lbl-${edge.key}`}
                  type="button"
                  className={cls}
                  style={{ left: edge.lx, top: edge.ly }}
                  onClick={(e) => {
                    e.stopPropagation();
                    selectEdge(edge.tr);
                  }}
                >
                  {edge.tr.name}
                </button>
              );
            })}

          {workflow.statuses.map((s) => {
            const p = posMap.get(s.statusKey);
            if (!p) return null;
            const related = isNodeRelated(s);
            const cls = [
              'flow-node',
              `cat-${s.category}`,
              selectedNodeId === s.id ? 'selected' : '',
              hasSelection && !related ? 'dimmed' : '',
            ]
              .filter(Boolean)
              .join(' ');
            return (
              <div
                key={s.id}
                className={cls}
                style={{ left: p.x, top: p.y }}
                onPointerDown={(e) => handleNodePointerDown(e, s)}
                onPointerMove={handleNodePointerMove}
                onPointerUp={(e) => handleNodePointerUp(e, s)}
                onClick={(e) => e.stopPropagation()}
              >
                <span className="flow-port flow-port-top" />
                <div className="flow-node-title">{s.name.toUpperCase()}</div>
                <div className="flow-node-key mono">{s.statusKey}</div>
                <span className="flow-port flow-port-bottom" />
              </div>
            );
          })}
        </div>
      </div>

      {selectedNode && (
        <div className="inspector-box">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
            <strong>Edit Status: <span className="mono">{selectedNode.statusKey}</span></strong>
            <button type="button" className="btn btn-sm btn-danger" onClick={() => handleDeleteNode(selectedNode.id)}>Delete</button>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Display Name</label>
              <input className="input" value={editNodeName} onChange={(e) => setEditNodeName(e.target.value)} />
            </div>
            <div className="field">
              <label>Category</label>
              <select className="select" value={editNodeCat} onChange={(e) => setEditNodeCat(e.target.value)}>
                <option value="draft">draft</option>
                <option value="approval">approval</option>
                <option value="in_progress">in_progress</option>
                <option value="deploying">deploying</option>
                <option value="done">done</option>
                <option value="failed">failed</option>
              </select>
            </div>
          </div>
          <div className="field" style={{ marginTop: 10 }}>
            <label>On-Enter Actions (JSON array, empty = none)</label>
            <textarea
              className="textarea mono"
              rows={5}
              placeholder='[{"type": "deploy", "env": "staging"}]'
              value={editNodeActionsText}
              onChange={(e) => setEditNodeActionsText(e.target.value)}
            />
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
              Supported: <code>deploy</code> (<code>env</code>), <code>rollback</code> (<code>env</code>), <code>notify</code> (<code>template</code>, <code>notifyGroupId</code> / <code>"$system.notifyGroupId"</code>, <code>channel</code>, <code>recipients</code>), <code>assign</code> (<code>target</code>)
            </div>
          </div>
          <div style={{ marginTop: 10 }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleSaveNode}>Save Status</button>
          </div>
        </div>
      )}

      {selectedEdge && editEdge && (
        <div className="inspector-box">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
            <strong>Edit Transition: <span className="mono">{selectedEdge.transitionKey}</span></strong>
            <button type="button" className="btn btn-sm btn-danger" onClick={() => handleDeleteEdge(selectedEdge.id)}>Delete</button>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Name</label>
              <input className="input" value={editEdge.name} onChange={(e) => setEditEdge({ ...editEdge, name: e.target.value })} />
            </div>
            <div className="field">
              <label>From Status (comma-separated)</label>
              <input className="input mono" value={editEdge.fromStatusKey} onChange={(e) => setEditEdge({ ...editEdge, fromStatusKey: e.target.value })} />
            </div>
            <div className="field">
              <label>To Status</label>
              <select className="select mono" value={editEdge.toStatusKey} onChange={(e) => setEditEdge({ ...editEdge, toStatusKey: e.target.value })}>
                {workflow.statuses.map((st) => <option key={st.statusKey} value={st.statusKey}>{st.statusKey}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Required Permission</label>
              <input className="input mono" value={editEdge.requiredPermission} onChange={(e) => setEditEdge({ ...editEdge, requiredPermission: e.target.value })} />
            </div>
          </div>
          <div className="field" style={{ marginTop: 10 }}>
            <label>Guard Rule (JSON, empty = allow)</label>
            <textarea className="textarea mono" value={editEdge.guardRuleText} onChange={(e) => setEditEdge({ ...editEdge, guardRuleText: e.target.value })} />
          </div>
          <div className="field" style={{ marginTop: 10 }}>
            <label>Actions (JSON array, empty = none)</label>
            <textarea
              className="textarea mono"
              rows={5}
              placeholder='[{"type": "deploy", "env": "staging"}]'
              value={editEdge.actionsText}
              onChange={(e) => setEditEdge({ ...editEdge, actionsText: e.target.value })}
            />
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
              Supported: <code>deploy</code> (<code>env</code>), <code>rollback</code> (<code>env</code>), <code>notify</code> (<code>template</code>, <code>notifyGroupId</code> / <code>"$system.notifyGroupId"</code>, <code>channel</code>, <code>recipients</code>), <code>assign</code> (<code>target</code>)
            </div>
          </div>
          <div style={{ marginTop: 10 }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleSaveEdge}>Save Transition</button>
          </div>
        </div>
      )}

      {showConflictEditor && (
        <div className="wf-inspector" style={{ marginTop: 14 }}>
          <div className="wf-inspector-header">
            <strong>Conflict Check Rules (Pre-Staging Gate)</strong>
            <button type="button" className="btn btn-sm" onClick={() => setShowConflictEditor(false)}>Close</button>
          </div>
          {(() => {
            let parsedCfg: ConflictRulesConfig = initialConflict;
            try {
              parsedCfg = { ...initialConflict, ...(JSON.parse(conflictJsonText) as Partial<ConflictRulesConfig>) };
            } catch {
              // ignore parse errors while typing
            }
            return (
              <>
                <div className="row" style={{ gap: 18, flexWrap: 'wrap', marginBottom: 10 }}>
                  <label className="row" style={{ cursor: 'pointer', gap: 6 }}>
                    <input
                      type="checkbox"
                      checked={parsedCfg.noDuplicateServices}
                      onChange={(e) => updateConflictField('noDuplicateServices', e.target.checked)}
                    />
                    <span>Disallow duplicate services in the same release</span>
                  </label>
                  <label className="row" style={{ cursor: 'pointer', gap: 6 }}>
                    <input
                      type="checkbox"
                      checked={parsedCfg.noVersionDowngrade}
                      onChange={(e) => updateConflictField('noVersionDowngrade', e.target.checked)}
                    />
                    <span>Block version lower than active online version</span>
                  </label>
                  <label className="row" style={{ cursor: 'pointer', gap: 6 }}>
                    <input
                      type="checkbox"
                      checked={parsedCfg.blockOnEarlierPendingRelease}
                      onChange={(e) => updateConflictField('blockOnEarlierPendingRelease', e.target.checked)}
                    />
                    <span>Block if an earlier pending release deploys the same service</span>
                  </label>
                </div>
                <div className="field">
                  <label>Rule Config (JSON — editable script configuration)</label>
                  <textarea
                    className="textarea mono"
                    rows={6}
                    value={conflictJsonText}
                    onChange={(e) => setConflictJsonText(e.target.value)}
                  />
                </div>
                <div style={{ marginTop: 10 }}>
                  <button type="button" className="btn btn-primary btn-sm" onClick={handleSaveConflictRules}>
                    Save Conflict Rules
                  </button>
                </div>
              </>
            );
          })()}
        </div>
      )}

      {showAddStatus && (
        <div className="modal-backdrop" onClick={() => setShowAddStatus(false)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={handleAddStatus}>
            <div className="modal-header">
              <h3 className="modal-title">Add Status</h3>
              <button type="button" className="btn btn-sm" onClick={() => setShowAddStatus(false)}>Close</button>
            </div>
            <div className="form-grid">
              <div className="field">
                <label>Status Key</label>
                <input className="input mono" placeholder="qa_review" value={newStatus.statusKey} onChange={(e) => setNewStatus({ ...newStatus, statusKey: e.target.value })} required />
              </div>
              <div className="field">
                <label>Name</label>
                <input className="input" placeholder="QA Review" value={newStatus.name} onChange={(e) => setNewStatus({ ...newStatus, name: e.target.value })} required />
              </div>
              <div className="field">
                <label>Category</label>
                <select className="select" value={newStatus.category} onChange={(e) => setNewStatus({ ...newStatus, category: e.target.value })}>
                  <option value="draft">draft</option>
                  <option value="approval">approval</option>
                  <option value="in_progress">in_progress</option>
                  <option value="deploying">deploying</option>
                  <option value="done">done</option>
                  <option value="failed">failed</option>
                </select>
              </div>
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label>On-Enter Actions (JSON array, optional)</label>
              <textarea
                className="textarea mono"
                rows={4}
                placeholder='[{"type": "deploy", "env": "staging"}]'
                value={newStatus.onEnterActionsText}
                onChange={(e) => setNewStatus({ ...newStatus, onEnterActionsText: e.target.value })}
              />
            </div>
            <div className="modal-footer">
              <button type="button" className="btn" onClick={() => setShowAddStatus(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary">Add Status</button>
            </div>
          </form>
        </div>
      )}

      {showAddTransition && (
        <div className="modal-backdrop" onClick={() => setShowAddTransition(false)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={handleAddTransition}>
            <div className="modal-header">
              <h3 className="modal-title">Add Transition</h3>
              <button type="button" className="btn btn-sm" onClick={() => setShowAddTransition(false)}>Close</button>
            </div>
            <div className="form-grid">
              <div className="field">
                <label>Key</label>
                <input className="input mono" placeholder="send_to_qa" value={newTr.transitionKey} onChange={(e) => setNewTr({ ...newTr, transitionKey: e.target.value })} required />
              </div>
              <div className="field">
                <label>Name</label>
                <input className="input" placeholder="Send to QA" value={newTr.name} onChange={(e) => setNewTr({ ...newTr, name: e.target.value })} required />
              </div>
              <div className="field">
                <label>From Status</label>
                <input className="input mono" value={newTr.fromStatusKey} onChange={(e) => setNewTr({ ...newTr, fromStatusKey: e.target.value })} required />
              </div>
              <div className="field">
                <label>To Status</label>
                <select className="select mono" value={newTr.toStatusKey} onChange={(e) => setNewTr({ ...newTr, toStatusKey: e.target.value })}>
                  {workflow.statuses.map((st) => <option key={st.statusKey} value={st.statusKey}>{st.statusKey}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Required Permission</label>
                <input className="input mono" value={newTr.requiredPermission} onChange={(e) => setNewTr({ ...newTr, requiredPermission: e.target.value })} />
              </div>
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label>Guard Rule (JSON, optional)</label>
              <textarea className="textarea mono" value={newTr.guardRuleText} onChange={(e) => setNewTr({ ...newTr, guardRuleText: e.target.value })} />
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label>Actions (JSON array, optional)</label>
              <textarea
                className="textarea mono"
                rows={4}
                placeholder='[{"type": "notify", "channel": "in-app", "template": "...", "recipients": ["qa@fluxa.dev"]}]'
                value={newTr.actionsText}
                onChange={(e) => setNewTr({ ...newTr, actionsText: e.target.value })}
              />
            </div>
            <div className="modal-footer">
              <button type="button" className="btn" onClick={() => setShowAddTransition(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary">Add Transition</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
