import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { compiledOperation } from '../core/document/toSceneParts';
import { getPart } from '../core/document/document';
import { useDocumentStore } from '../store/documentStore';
import { useUIStore } from '../store/uiStore';
import {
  IconCutOut,
  IconDuplicate,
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
 * Floating action pill opened by long-press (2D or 3D) or right-click on a part:
 * Duplicate, Group, Cut Out, Mirror, Hide, Delete. Dismisses on Escape or an outside tap.
 */
export function ContextPill() {
  const pill = useUIStore((s) => s.contextPill);
  const close = useUIStore((s) => s.closeContextPill);
  const part = useDocumentStore((s) =>
    pill ? getPart(s.history.present, pill.partId) : undefined,
  );
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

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
  }, [pill, part]);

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

  // The part vanished (deleted / undone): nothing left to act on.
  useEffect(() => {
    if (pill && !part) close();
  }, [pill, part, close]);

  if (!pill || !part) return null;

  const store = useDocumentStore.getState();
  const id = part.id;
  const act = (fn: () => void) => () => {
    store.selectPart(id);
    fn();
    close();
  };
  const actions: Action[] = [
    { id: 'duplicate', label: 'Duplicate', icon: <IconDuplicate />, run: act(() => store.duplicatePart(id)) },
    {
      id: 'group',
      label: part.groupId ? 'Ungroup' : 'Group',
      icon: <IconFolder />,
      run: act(() => store.groupPart(id, part.groupId ? null : undefined)),
    },
    {
      id: 'cutout',
      label: 'Cut Out',
      icon: <IconCutOut />,
      pressed: compiledOperation(part) === 'subtract',
      disabled: part.locked,
      run: act(() => store.toggleCutOut(id)),
    },
    {
      id: 'mirror',
      label: 'Mirror',
      icon: <IconMirrorX />,
      pressed: part.mirrorX,
      disabled: part.locked,
      run: act(() => store.toggleMirror(id)),
    },
    { id: 'hide', label: 'Hide', icon: <IconEyeOff />, run: act(() => store.toggleVisible(id)) },
    { id: 'delete', label: 'Delete', icon: <IconTrash />, run: act(() => store.deleteSelectedPart()) },
  ];

  return (
    <div
      ref={ref}
      className={styles.pill}
      role="toolbar"
      aria-label={`Actions for ${part.name}`}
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
