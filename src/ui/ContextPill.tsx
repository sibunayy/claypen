import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { compiledOperation } from '../core/document/toSceneParts';
import { getPart } from '../core/document/document';
import { getGroup, isEffectivelyLocked } from '../core/document/hierarchy';
import { useDocumentStore } from '../store/documentStore';
import { useUIStore } from '../store/uiStore';
import {
  IconCutOut,
  IconDuplicate,
  IconEye,
  IconEyeOff,
  IconFolder,
  IconMirrorX,
  IconTrash,
} from './Icons';
import styles from './ContextPill.module.css';

interface Action {
  id: string;
  label: string;
  icon: ReactNode;
  pressed?: boolean;
  /** Locked parts can't be re-shaped: Cut Out and Mirror are unavailable (same rule as the Inspector). */
  disabled?: boolean;
  run: () => void;
}

const EDGE_MARGIN = 12;
const ANCHOR_GAP = 14;

/**
 * Floating action pill opened by long-press (2D or 3D) or right-click on a part, or long-press /
 * right-click on a Layer Shelf row (parts AND groups): Duplicate, Group / Ungroup, Cut Out,
 * Mirror, Hide / Show, Delete. Dismisses on Escape or an outside tap.
 */
export function ContextPill() {
  const pill = useUIStore((s) => s.contextPill);
  const close = useUIStore((s) => s.closeContextPill);
  const part = useDocumentStore((s) => (pill ? getPart(s.history.present, pill.nodeId) : undefined));
  const group = useDocumentStore((s) => (pill ? getGroup(s.history.present, pill.nodeId) : undefined));
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const node = part ?? group;

  // Place above the press point (flip below when there is no room), clamped inside the viewport.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!pill || !el) {
      setPos(null);
      return;
    }
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let top = pill.y - h - ANCHOR_GAP;
    if (top < EDGE_MARGIN) top = Math.min(vh - h - EDGE_MARGIN, pill.y + ANCHOR_GAP);
    const left = Math.min(Math.max(EDGE_MARGIN, pill.x - w / 2), Math.max(EDGE_MARGIN, vw - w - EDGE_MARGIN));
    setPos({ left, top: Math.max(EDGE_MARGIN, top) });
  }, [pill, part, group]);

  useEffect(() => {
    if (!pill) return;
    ref.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    };
    const onPointerDown = (e: PointerEvent): void => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return;
      close();
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [pill, close]);

  // The node vanished (deleted / undone): nothing left to act on.
  useEffect(() => {
    if (pill && !node) close();
  }, [pill, node, close]);

  if (!pill || !node) return null;

  const store = useDocumentStore.getState();
  const id = node.id;
  const isGroup = group !== undefined;
  const locked = isEffectivelyLocked(useDocumentStore.getState().history.present, node.id);
  const cut = part ? compiledOperation(part) === 'subtract' : false;
  const act = (fn: () => void) => () => {
    store.selectNodes([id]);
    fn();
    close();
  };

  const actions: Action[] = [
    { id: 'duplicate', label: 'Duplicate', icon: <IconDuplicate />, run: act(() => store.duplicatePart(id)) },
    isGroup
      ? { id: 'group', label: 'Ungroup', icon: <IconFolder />, run: act(() => store.ungroupSelection()) }
      : part?.groupId
        ? { id: 'group', label: 'Ungroup', icon: <IconFolder />, run: act(() => store.groupPart(id, null)) }
        : { id: 'group', label: 'Group', icon: <IconFolder />, run: act(() => store.groupPart(id, undefined)) },
    ...(isGroup
      ? []
      : [
          {
            id: 'cutout',
            label: 'Cut Out',
            icon: <IconCutOut />,
            pressed: cut,
            disabled: locked,
            run: act(() => store.toggleCutOut(id)),
          } satisfies Action,
        ]),
    {
      id: 'mirror',
      label: 'Mirror',
      icon: <IconMirrorX />,
      pressed: node.mirrorX,
      disabled: locked,
      run: act(() => store.toggleMirror(id)),
    },
    {
      id: 'hide',
      label: node.visible ? 'Hide' : 'Show',
      icon: node.visible ? <IconEyeOff /> : <IconEye />,
      run: act(() => store.toggleVisible(id)),
    },
    {
      id: 'delete',
      label: 'Delete',
      icon: <IconTrash />,
      disabled: locked,
      run: act(() => store.deleteSelectedPart()),
    },
  ];

  return (
    <div
      ref={ref}
      className={styles.pill}
      role="toolbar"
      aria-label={`Actions for ${node.name}`}
      data-testid="context-pill"
      style={{
        left: pos?.left ?? 0,
        top: pos?.top ?? 0,
        visibility: pos ? 'visible' : 'hidden',
      }}
    >
      {actions.map((a) => (
        <button
          key={a.id}
          type="button"
          className={`${styles.action} ${a.pressed ? styles.actionOn : ''} ${a.id === 'cutout' && a.pressed ? styles.actionCut : ''}`}
          aria-pressed={a.pressed}
          disabled={a.disabled}
          title={a.disabled ? 'Unlock in Layers to change this' : undefined}
          onClick={a.run}
        >
          {a.icon}
          <span>{a.label}</span>
        </button>
      ))}
    </div>
  );
}
