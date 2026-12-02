import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { isParametricKind, nextPartId, nextPartName } from '../../core/document/document';
import { createShapePart, SHAPE_LABELS } from '../../core/document/factories';
import {
  getGroup,
  getNodeKind,
  isEffectivelyLocked,
  isEffectivelyVisible,
} from '../../core/document/hierarchy';
import { compiledOperation } from '../../core/document/toSceneParts';
import type { DocumentPart, PartGroup } from '../../core/document/types';
import { useDocumentStore } from '../../store/documentStore';
import { useUIStore } from '../../store/uiStore';
import {
  IconArrowDown,
  IconArrowUp,
  IconChevronDown,
  IconChevronRight,
  IconCutOut,
  IconDuplicate,
  IconEye,
  IconEyeOff,
  IconFolder,
  IconLock,
  IconMirrorX,
  IconMultiSelect,
  IconPencil,
  IconPlus,
  IconShapeCircle,
  IconTrash,
  IconUngroup,
  IconUnlock,
  IconUnnest,
  SHAPE_ICONS,
} from '../Icons';
import { buildLayerRows, resolveDrop, resolveStep, resolveUnnest, type DropZone } from './layerTree';
import { rgbToHex } from './partPatches';
import styles from './Inspector.module.css';

const DRAG_THRESHOLD_PX = 6;
const LONG_PRESS_MS = 500;
const LONG_PRESS_SLOP_PX = 8;
const DOUBLE_TAP_MS = 350;
const MAX_INDENT_DEPTH = 4;

interface DropHint {
  readonly targetId: string;
  readonly zone: DropZone;
}

interface DragState {
  readonly id: string;
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  active: boolean;
}

function ShapeThumb({ part }: { part: DocumentPart }) {
  const Icon = isParametricKind(part.shape)
    ? SHAPE_ICONS[part.shape]
    : isParametricKind(part.sourceKind)
      ? SHAPE_ICONS[part.sourceKind]
      : IconShapeCircle;
  return <Icon width={18} height={18} />;
}

/**
 * The Layer Shelf: a true nested tree of Parts and Groups (folders), top of the stack first.
 * Tap selects, the leading cell drags to reorder / nest, long-press or right-click opens the
 * action pill, and Move Up / Move Down / Unnest give an accessible alternative to dragging.
 */
export function LayersPanel() {
  const doc = useDocumentStore((s) => s.history.present);
  const selectedIds = useDocumentStore((s) => s.selectedIds);
  const selectNodes = useDocumentStore((s) => s.selectNodes);
  const toggleNodeSelection = useDocumentStore((s) => s.toggleNodeSelection);
  const toggleVisible = useDocumentStore((s) => s.toggleVisible);
  const toggleLocked = useDocumentStore((s) => s.toggleLocked);
  const toggleGroupCollapsed = useDocumentStore((s) => s.toggleGroupCollapsed);
  const renameNode = useDocumentStore((s) => s.renameNode);
  const moveNode = useDocumentStore((s) => s.moveNode);
  const groupSelection = useDocumentStore((s) => s.groupSelection);
  const ungroupSelection = useDocumentStore((s) => s.ungroupSelection);
  const duplicateSelection = useDocumentStore((s) => s.duplicateSelection);
  const deleteSelectedPart = useDocumentStore((s) => s.deleteSelectedPart);
  const showToast = useDocumentStore((s) => s.showToast);
  const addPart = useDocumentStore((s) => s.addPart);

  const [multi, setMulti] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [hint, setHint] = useState<DropHint | null>(null);

  const listRef = useRef<HTMLUListElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const hintRef = useRef<DropHint | null>(null);
  const pressRef = useRef<{ timer: number; x: number; y: number; fired: boolean } | null>(null);
  const lastTapRef = useRef<{ id: string; at: number } | null>(null);

  const rows = useMemo(() => buildLayerRows(doc), [doc]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const soleId = selectedIds.length === 1 ? (selectedIds[0] ?? null) : null;
  const hasGroupSelected = selectedIds.some((id) => getNodeKind(doc, id) === 'group');

  const addShape = (): void => {
    const state = useDocumentStore.getState();
    const current = state.history.present;
    const kind = state.toolOptions.shapeKind;
    addPart(
      createShapePart(
        kind,
        {
          id: nextPartId(current, kind),
          name: nextPartName(current, SHAPE_LABELS[kind]),
          position: [0, 22, 0],
          colour: state.toolOptions.activeColour,
        },
        { size: 14, starPoints: state.toolOptions.starPoints, starInnerRatio: state.toolOptions.starInnerRatio },
      ),
    );
  };

  const select = (id: string, additive: boolean): void => {
    if (additive) toggleNodeSelection(id);
    else selectNodes([id]);
  };

  // ---- drag to reorder / nest -------------------------------------------------------------

  const setHintBoth = (next: DropHint | null): void => {
    const prev = hintRef.current;
    if (prev?.targetId === next?.targetId && prev?.zone === next?.zone) return;
    hintRef.current = next;
    setHint(next);
  };

  const hitTest = (clientY: number, draggedId: string): DropHint | null => {
    const list = listRef.current;
    if (!list) return null;
    const items = Array.from(list.querySelectorAll<HTMLElement>('[data-node-id]'));
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return null;

    let el: HTMLElement | undefined = items.find((item) => {
      const r = item.getBoundingClientRect();
      return clientY >= r.top && clientY < r.bottom;
    });
    let forcedZone: DropZone | null = null;
    if (!el) {
      if (clientY < first.getBoundingClientRect().top) {
        el = first;
        forcedZone = 'above';
      } else {
        el = last;
        forcedZone = 'below';
      }
    }
    const targetId = el.dataset.nodeId;
    if (!targetId) return null;

    const rect = el.getBoundingClientRect();
    const frac = rect.height > 0 ? (clientY - rect.top) / rect.height : 0.5;
    let zone: DropZone;
    if (forcedZone) zone = forcedZone;
    else if (el.dataset.kind === 'group') {
      const open = el.dataset.expanded === 'true';
      zone = frac < 0.28 ? 'above' : frac > 0.72 && !open ? 'below' : 'into';
    } else {
      zone = frac < 0.5 ? 'above' : 'below';
    }

    const state = useDocumentStore.getState().history.present;
    return resolveDrop(state, draggedId, targetId, zone) ? { targetId, zone } : null;
  };

  const endDrag = (): void => {
    dragRef.current = null;
    hintRef.current = null;
    setDragId(null);
    setHint(null);
  };

  useEffect(() => {
    if (dragId === null) return;
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        endDrag();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [dragId]);

  const onLeadPointerDown = (e: PointerEvent<HTMLButtonElement>, id: string): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      id,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
    };
  };

  const onLeadPointerMove = (e: PointerEvent<HTMLButtonElement>): void => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (!drag.active) {
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < DRAG_THRESHOLD_PX) return;
      drag.active = true;
      setDragId(drag.id);
    }
    setHintBoth(hitTest(e.clientY, drag.id));
  };

  const onLeadPointerUp = (e: PointerEvent<HTMLButtonElement>, id: string, tap: () => void): void => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const finalHint = drag.active ? hintRef.current : null;
    const wasDrag = drag.active;
    endDrag();
    if (!wasDrag) {
      tap();
      return;
    }
    if (!finalHint) return;
    const current = useDocumentStore.getState().history.present;
    const target = resolveDrop(current, id, finalHint.targetId, finalHint.zone);
    if (!target) return;
    moveNode(id, target.parentId, target.index);
    if (finalHint.zone === 'into') showToast('Moved into folder');
  };

  const onLeadKeyClick = (e: MouseEvent<HTMLButtonElement>, tap: () => void): void => {
    // Pointer clicks are handled on pointer-up; this is the keyboard / assistive-tech path.
    if (e.detail === 0) tap();
  };

  // ---- long-press / right-click ---------------------------------------------------------

  const clearPress = (): void => {
    const press = pressRef.current;
    if (press) window.clearTimeout(press.timer);
  };

  const onNamePointerDown = (e: PointerEvent<HTMLButtonElement>, id: string): void => {
    clearPress();
    pressRef.current = null;
    if (e.pointerType === 'mouse') return;
    const x = e.clientX;
    const y = e.clientY;
    const press = {
      x,
      y,
      fired: false,
      timer: window.setTimeout(() => {
        press.fired = true;
        useUIStore.getState().openContextPill(id, x, y);
      }, LONG_PRESS_MS),
    };
    pressRef.current = press;
  };

  const onNamePointerMove = (e: PointerEvent<HTMLButtonElement>): void => {
    const press = pressRef.current;
    if (!press || press.fired) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > LONG_PRESS_SLOP_PX) clearPress();
  };

  const onNameClick = (e: MouseEvent<HTMLButtonElement>, id: string): void => {
    const press = pressRef.current;
    pressRef.current = null;
    clearPress();
    if (press?.fired) return;
    const additive = multi || e.shiftKey || e.metaKey || e.ctrlKey;
    if (additive) {
      lastTapRef.current = null;
      select(id, true);
      return;
    }
    const now = Date.now();
    const last = lastTapRef.current;
    if (last && last.id === id && now - last.at < DOUBLE_TAP_MS) {
      lastTapRef.current = null;
      selectNodes([id]);
      setEditingId(id);
      return;
    }
    lastTapRef.current = { id, at: now };
    select(id, false);
  };

  const onContextMenu = (e: MouseEvent<HTMLElement>, id: string): void => {
    e.preventDefault();
    clearPress();
    useUIStore.getState().openContextPill(id, e.clientX, e.clientY);
  };

  // ---- toolbar -----------------------------------------------------------------------------

  const stepTarget = (dir: 'up' | 'down'): void => {
    if (soleId === null) return;
    const target = resolveStep(doc, soleId, dir);
    if (target) moveNode(soleId, target.parentId, target.index);
  };
  const upTarget = soleId !== null ? resolveStep(doc, soleId, 'up') : null;
  const downTarget = soleId !== null ? resolveStep(doc, soleId, 'down') : null;
  const unnestTarget = soleId !== null ? resolveUnnest(doc, soleId) : null;
  const soleLocked = soleId !== null && isEffectivelyLocked(doc, soleId);

  return (
    <div className={styles.layersTree}>
      <div className={styles.layersHeader}>
        <span className={styles.layersTitle}>Scene</span>
        <button type="button" className={styles.addBtn} onClick={addShape}>
          <IconPlus width={16} height={16} />
          <span>Add Shape</span>
        </button>
      </div>

      <div className={styles.layersToolbar} role="toolbar" aria-label="Layer actions">
        <button
          type="button"
          className={`${styles.toolbarBtn} ${multi ? styles.toolbarBtnOn : ''}`}
          aria-pressed={multi}
          data-testid="layers-multi"
          title="Tap several rows to select them together"
          onClick={() => setMulti((m) => !m)}
        >
          <IconMultiSelect width={18} height={18} />
          <span>Multi</span>
        </button>
        <button
          type="button"
          className={styles.toolbarBtn}
          disabled={selectedIds.length === 0}
          data-testid="layers-group"
          onClick={() => {
            groupSelection();
            showToast('Grouped');
          }}
        >
          <IconFolder width={18} height={18} />
          <span>Group</span>
        </button>
        <button
          type="button"
          className={styles.toolbarBtn}
          disabled={!hasGroupSelected}
          data-testid="layers-ungroup"
          onClick={() => {
            ungroupSelection();
            showToast('Ungrouped');
          }}
        >
          <IconUngroup width={18} height={18} />
          <span>Ungroup</span>
        </button>
        <button
          type="button"
          className={styles.toolbarBtn}
          disabled={selectedIds.length === 0}
          data-testid="layers-duplicate"
          onClick={() => {
            duplicateSelection();
            showToast('Duplicated selection');
          }}
        >
          <IconDuplicate width={18} height={18} />
          <span>Duplicate</span>
        </button>
      </div>

      {soleId !== null && (
        <div className={styles.layersStrip} role="toolbar" aria-label="Arrange selected layer">
          <button
            type="button"
            className={styles.stripBtn}
            aria-label="Move Up"
            title="Move Up"
            disabled={upTarget === null}
            data-testid="layer-move-up"
            onClick={() => stepTarget('up')}
          >
            <IconArrowUp width={18} height={18} />
          </button>
          <button
            type="button"
            className={styles.stripBtn}
            aria-label="Move Down"
            title="Move Down"
            disabled={downTarget === null}
            data-testid="layer-move-down"
            onClick={() => stepTarget('down')}
          >
            <IconArrowDown width={18} height={18} />
          </button>
          <button
            type="button"
            className={styles.stripBtn}
            aria-label="Unnest"
            title="Move out of its folder"
            disabled={unnestTarget === null}
            data-testid="layer-unnest"
            onClick={() => {
              if (unnestTarget) moveNode(soleId, unnestTarget.parentId, unnestTarget.index);
            }}
          >
            <IconUnnest width={18} height={18} />
          </button>
          <button
            type="button"
            className={styles.stripBtn}
            aria-label="Rename"
            title="Rename"
            data-testid="layer-rename"
            onClick={() => setEditingId(soleId)}
          >
            <IconPencil width={18} height={18} />
          </button>
          <button
            type="button"
            className={styles.stripBtn}
            aria-label="Delete"
            title={soleLocked ? 'Unlock to delete' : 'Delete'}
            disabled={soleLocked}
            data-testid="layer-delete"
            onClick={deleteSelectedPart}
          >
            <IconTrash width={18} height={18} />
          </button>
        </div>
      )}

      {rows.length === 0 ? (
        <div className={styles.layersEmpty}>
          <p className={styles.emptyHint}>No shapes yet. Tap Add Shape to start.</p>
        </div>
      ) : (
        <ul
          ref={listRef}
          className={styles.layerList}
          data-testid="layers-list"
          aria-label="Shapes and folders in this toy"
        >
          {rows.map((row) => {
            const node: DocumentPart | PartGroup | undefined =
              row.kind === 'group' ? getGroup(doc, row.id) : doc.parts.find((p) => p.id === row.id);
            if (!node) return null;
            const part = row.kind === 'part' ? (node as DocumentPart) : null;
            const group = row.kind === 'group' ? (node as PartGroup) : null;
            const selected = selectedSet.has(row.id);
            const effVisible = isEffectivelyVisible(doc, row.id);
            const effLocked = isEffectivelyLocked(doc, row.id);
            const cut = part ? compiledOperation(part) === 'subtract' : false;
            const expanded = group ? !group.collapsed : false;
            const editing = editingId === row.id;
            const dropMode = hint?.targetId === row.id ? hint.zone : null;

            const tap = (): void => {
              if (group) toggleGroupCollapsed(row.id);
              else select(row.id, multi);
            };

            return (
              <li
                key={row.id}
                data-testid="layer-row"
                data-node-id={row.id}
                data-kind={row.kind}
                data-depth={row.depth}
                data-expanded={group ? (expanded ? 'true' : 'false') : undefined}
                className={[
                  styles.layerRow,
                  selected ? styles.layerRowSelected : '',
                  effVisible ? '' : styles.layerHidden,
                  dragId === row.id ? styles.layerDragging : '',
                  dropMode === 'above' ? styles.dropAbove : '',
                  dropMode === 'below' ? styles.dropBelow : '',
                  dropMode === 'into' ? styles.dropInto : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={{ paddingInlineStart: `calc(var(--space-4) + ${Math.min(row.depth, MAX_INDENT_DEPTH) * 14}px)` }}
                onContextMenu={(e) => onContextMenu(e, row.id)}
              >
                <button
                  type="button"
                  className={styles.layerLead}
                  aria-label={
                    group
                      ? `${expanded ? 'Collapse' : 'Expand'} ${group.name}`
                      : `Drag ${node.name} to reorder`
                  }
                  aria-expanded={group ? expanded : undefined}
                  title={group ? (expanded ? 'Collapse' : 'Expand') : 'Drag to reorder'}
                  data-testid={group ? 'group-toggle' : 'layer-lead'}
                  onPointerDown={(e) => onLeadPointerDown(e, row.id)}
                  onPointerMove={onLeadPointerMove}
                  onPointerUp={(e) => onLeadPointerUp(e, row.id, tap)}
                  onPointerCancel={endDrag}
                  onClick={(e) => onLeadKeyClick(e, tap)}
                >
                  {group ? (
                    <>
                      {expanded ? (
                        <IconChevronDown width={14} height={14} />
                      ) : (
                        <IconChevronRight width={14} height={14} />
                      )}
                      <IconFolder width={18} height={18} />
                    </>
                  ) : part ? (
                    <span className={styles.layerThumb}>
                      <ShapeThumb part={part} />
                      <span
                        className={styles.layerDot}
                        style={{ backgroundColor: rgbToHex(part.colour) }}
                        aria-hidden="true"
                      />
                    </span>
                  ) : null}
                </button>

                {editing ? (
                  <RenameField
                    initial={node.name}
                    onDone={(next) => {
                      setEditingId(null);
                      if (next !== null) renameNode(row.id, next);
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className={styles.layerMain}
                    aria-current={selected}
                    title={node.name}
                    data-testid="layer-name"
                    onPointerDown={(e) => onNamePointerDown(e, row.id)}
                    onPointerMove={onNamePointerMove}
                    onPointerUp={clearPress}
                    onPointerCancel={clearPress}
                    onClick={(e) => onNameClick(e, row.id)}
                    onKeyDown={(e: KeyboardEvent<HTMLButtonElement>) => {
                      if (e.key === 'F2') {
                        e.preventDefault();
                        setEditingId(row.id);
                      }
                    }}
                  >
                    <span className={styles.layerName}>{node.name}</span>
                    {group && (
                      <span
                        className={`${styles.layerCount} tabular-nums`}
                        data-testid="group-count"
                        title={`${row.childCount} inside`}
                      >
                        {row.childCount}
                        <span className={styles.srOnly}> inside</span>
                      </span>
                    )}
                    {cut && (
                      <span className={`${styles.layerTag} ${styles.layerTagCut}`} title="Cut Out">
                        <IconCutOut width={14} height={14} />
                        <span className={styles.srOnly}>Cut Out</span>
                      </span>
                    )}
                    {node.mirrorX && (
                      <span className={styles.layerTag} title="Mirror X">
                        <IconMirrorX width={14} height={14} />
                        <span className={styles.srOnly}>Mirror X</span>
                      </span>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  className={`${styles.layerBtn} ${node.visible ? '' : styles.layerBtnOn}`}
                  aria-pressed={!node.visible}
                  aria-label={node.visible ? `Hide ${node.name}` : `Show ${node.name}`}
                  data-testid="layer-visibility"
                  onClick={() => toggleVisible(row.id)}
                >
                  {node.visible ? <IconEye /> : <IconEyeOff />}
                </button>
                <button
                  type="button"
                  className={`${styles.layerBtn} ${node.locked ? styles.layerBtnOn : ''} ${
                    !node.locked && effLocked ? styles.layerBtnInherited : ''
                  }`}
                  aria-pressed={node.locked}
                  aria-label={node.locked ? `Unlock ${node.name}` : `Lock ${node.name}`}
                  data-testid="layer-lock"
                  onClick={() => toggleLocked(row.id)}
                >
                  {node.locked || effLocked ? <IconLock /> : <IconUnlock />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Inline rename: Enter / blur commits (one undo step), Escape cancels. */
function RenameField({ initial, onDone }: { initial: string; onDone: (next: string | null) => void }) {
  const [value, setValue] = useState(initial);
  const doneRef = useRef(false);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const finish = (commit: boolean): void => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDone(commit ? value : null);
  };

  return (
    <input
      ref={ref}
      className={styles.renameInput}
      type="text"
      aria-label="Layer name"
      data-testid="layer-rename-input"
      value={value}
      maxLength={40}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          finish(true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finish(false);
        }
      }}
    />
  );
}
