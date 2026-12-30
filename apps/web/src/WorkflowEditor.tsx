import { useRef, useState } from 'react';
import { apiRequest } from './api';

export interface WorkflowStatusItem {
  id: string;
  statusKey: string;
  name: string;
  category: string;
  posX: number;
  posY: number;
}

export interface WorkflowTransitionItem {
  id: string;
  transitionKey: string;
  name: string;
  fromStatusKey: string;
  toStatusKey: string;
  requiredPermission: string;
  guardRule: Record<string, unknown> | null;
}

export interface WorkflowData {
  id: string;
  name: string;
  description: string;
  startStatusKey: string;
  statuses: WorkflowStatusItem[];
  transitions: WorkflowTransitionItem[];
}

const NODE_W = 146;
const NODE_H = 82;
const PAD_X = 32;
const PAD_Y = 36;

function badgeClassForCategory(cat: string) {
  if (cat === 'done') return 'badge badge-success';
  if (cat === 'approval' || cat === 'deploying') return 'badge badge-warning';
  if (cat === 'failed') return 'badge badge-danger';
  return 'badge badge-primary';
}

interface Props {
  workflow: WorkflowData;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, error?: boolean) => void;
}

export function WorkflowEditor({ workflow, onRefresh, onNotify }: Props) {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [localPositions, setLocalPositions] = useState<Record<string, { x: number; y: number }>>({});
  const dragRef = useRef<{ id: string; startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);

  const [showAddStatus, setShowAddStatus] = useState(false);
  const [newStatus, setNewStatus] = useState({ statusKey: '', name: '', category: 'in_progress' });

  const [showAddTransition, setShowAddTransition] = useState(false);
  const [newTr, setNewTr] = useState({
    transitionKey: '',
    name: '',
    fromStatusKey: workflow.startStatusKey,
    toStatusKey: workflow.statuses[1]?.statusKey ?? workflow.startStatusKey,
    requiredPermission: 'release:approve',
    guardRuleText: '',
  });

  const [editNodeName, setEditNodeName] = useState('');
  const [editNodeCat, setEditNodeCat] = useState('in_progress');

  const [editEdge, setEditEdge] = useState<{
    name: string;
    fromStatusKey: string;
    toStatusKey: string;
    requiredPermission: string;
    guardRuleText: string;
  } | null>(null);

  const getPos = (s: WorkflowStatusItem, idx: number) => {
    const local = localPositions[s.id];
    if (local) return local;
    const x = s.posX || (idx % 5) * 180;
    const y = s.posY || Math.floor(idx / 5) * 140;
    return { x, y };
  };

  const posMap = new Map<string, { x: number; y: number; status: WorkflowStatusItem }>();
  let maxX = 860;
  let maxY = 260;
  workflow.statuses.forEach((s, idx) => {
    const p = getPos(s, idx);
    posMap.set(s.statusKey, { x: p.x + PAD_X, y: p.y + PAD_Y, status: s });
    maxX = Math.max(maxX, p.x + PAD_X + NODE_W + 60);
    maxY = Math.max(maxY, p.y + PAD_Y + NODE_H + 60);
  });

  function selectNode(s: WorkflowStatusItem) {
    setSelectedEdgeId(null);
    setEditEdge(null);
    setSelectedNodeId(s.id);
    setEditNodeName(s.name);
    setEditNodeCat(s.category);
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
    });
  }

  function handleNodePointerDown(e: React.PointerEvent, s: WorkflowStatusItem, idx: number) {
    e.stopPropagation();
    const p = getPos(s, idx);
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

  async function handleNodePointerUp(e: React.PointerEvent, s: WorkflowStatusItem) {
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

  async function handleSaveNode() {
    if (!selectedNodeId) return;
    try {
      await apiRequest(`/api/workflows/${workflow.id}/statuses/${selectedNodeId}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: editNodeName, category: editNodeCat }),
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
    try {
      await apiRequest(`/api/workflows/${workflow.id}/transitions/${selectedEdgeId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editEdge.name,
          fromStatusKey: editEdge.fromStatusKey,
          toStatusKey: editEdge.toStatusKey,
          requiredPermission: editEdge.requiredPermission,
          guardRule,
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
    try {
      await apiRequest(`/api/workflows/${workflow.id}/statuses`, {
        method: 'POST',
        body: JSON.stringify({
          statusKey: newStatus.statusKey,
          name: newStatus.name,
          category: newStatus.category,
          posX: 180,
          posY: 220,
        }),
      });
      setNewStatus({ statusKey: '', name: '', category: 'in_progress' });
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
          actions: [],
          displayOrder: workflow.transitions.length + 1,
        }),
      });
      setNewTr({ ...newTr, transitionKey: '', name: '', guardRuleText: '' });
      setShowAddTransition(false);
      await onRefresh();
      onNotify('Transition added');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add transition', true);
    }
  }

  // Expand transitions into drawable edges
  const edges: Array<{ key: string; tr: WorkflowTransitionItem; d: string; lx: number; ly: number }> = [];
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
      const sx = from.x + NODE_W;
      const sy = from.y + NODE_H / 2;
      const tx = to.x;
      const ty = to.y + NODE_H / 2;
      const dx = Math.abs(tx - sx);
      let d: string;
      let lx: number;
      let ly: number;
      if (tx > sx + 10) {
        const cx = Math.max(40, dx * 0.45);
        d = `M ${sx} ${sy} C ${sx + cx} ${sy}, ${tx - cx} ${ty}, ${tx} ${ty}`;
        lx = (sx + tx) / 2;
        ly = (sy + ty) / 2 - 10;
      } else {
        // Vertical or loopback connection
        const bx = from.x + NODE_W / 2;
        const by = from.y + NODE_H;
        const ex = to.x + NODE_W / 2;
        const ey = to.y;
        if (Math.abs(ey - by) > 20 && ey > by) {
          d = `M ${bx} ${by} C ${bx} ${by + 30}, ${ex} ${ey - 30}, ${ex} ${ey}`;
          lx = (bx + ex) / 2;
          ly = (by + ey) / 2;
        } else {
          const arcY = Math.max(from.y, to.y) + NODE_H + 34;
          d = `M ${bx} ${by} C ${bx} ${arcY}, ${ex} ${arcY}, ${ex} ${ey + NODE_H}`;
          lx = (bx + ex) / 2;
          ly = arcY - 6;
        }
      }
      edges.push({ key: `${tr.id}-${fk}-${fIdx}`, tr, d, lx, ly });
    });
  }

  const selectedNode = workflow.statuses.find((s) => s.id === selectedNodeId) ?? null;
  const selectedEdge = workflow.transitions.find((t) => t.id === selectedEdgeId) ?? null;

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h2 className="card-title">{workflow.name}</h2>
          <div className="muted">{workflow.description}</div>
        </div>
        <div className="row">
          <button type="button" className="btn btn-sm" onClick={() => setShowAddStatus(true)}>+ Add Status</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowAddTransition(true)}>+ Add Transition</button>
        </div>
      </div>

      <div className="flowchart-wrap">
        <div className="flowchart-canvas" style={{ width: maxX, height: maxY }} onClick={() => { setSelectedNodeId(null); setSelectedEdgeId(null); setEditEdge(null); }}>
          <svg className="flowchart-svg" width={maxX} height={maxY}>
            <defs>
              <marker id={`arrow-${workflow.id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#94a3b8" />
              </marker>
              <marker id={`arrow-sel-${workflow.id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#4f46e5" />
              </marker>
            </defs>
            {edges.map((edge) => {
              const isSel = selectedEdgeId === edge.tr.id;
              return (
                <path
                  key={edge.key}
                  d={edge.d}
                  className={`flowchart-edge ${isSel ? 'selected' : ''}`}
                  markerEnd={`url(#${isSel ? `arrow-sel-${workflow.id}` : `arrow-${workflow.id}`})`}
                  onClick={(e) => {
                    e.stopPropagation();
                    selectEdge(edge.tr);
                  }}
                />
              );
            })}
          </svg>

          {edges.map((edge) => (
            <button
              key={`lbl-${edge.key}`}
              type="button"
              className={`flowchart-edge-label ${selectedEdgeId === edge.tr.id ? 'selected' : ''}`}
              style={{ left: edge.lx, top: edge.ly }}
              onClick={(e) => {
                e.stopPropagation();
                selectEdge(edge.tr);
              }}
            >
              {edge.tr.name}
            </button>
          ))}

          {workflow.statuses.map((s, idx) => {
            const p = getPos(s, idx);
            const isSel = selectedNodeId === s.id;
            return (
              <div
                key={s.id}
                className={`flow-node ${isSel ? 'selected' : ''}`}
                style={{ left: p.x + PAD_X, top: p.y + PAD_Y }}
                onPointerDown={(e) => handleNodePointerDown(e, s, idx)}
                onPointerMove={handleNodePointerMove}
                onPointerUp={(e) => handleNodePointerUp(e, s)}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flow-node-title">{s.name}</div>
                <div className="flow-node-key mono">{s.statusKey}</div>
                <span className={badgeClassForCategory(s.category)}>{s.category}</span>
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
            <button type="button" className="btn btn-primary" onClick={handleSaveNode}>Save Status</button>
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
            <textarea className="textarea" value={editEdge.guardRuleText} onChange={(e) => setEditEdge({ ...editEdge, guardRuleText: e.target.value })} />
          </div>
          <div style={{ marginTop: 10 }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleSaveEdge}>Save Transition</button>
          </div>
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
              <textarea className="textarea" value={newTr.guardRuleText} onChange={(e) => setNewTr({ ...newTr, guardRuleText: e.target.value })} />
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
