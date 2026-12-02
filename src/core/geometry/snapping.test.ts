import { describe, expect, it } from 'vitest';
import type { WorldBounds } from '../sdf/bounds';
import type { Vec3 } from './transforms';
import {
  DEFAULT_ANGLE_STEP_DEG,
  snapAngleDeg,
  snapAngleRad,
  snapPosition,
  translateBounds,
} from './snapping';

function box(cx: number, cy: number, cz: number, half = 5): WorldBounds {
  return {
    minX: cx - half,
    maxX: cx + half,
    minY: cy - half,
    maxY: cy + half,
    minZ: cz - half,
    maxZ: cz + half,
  };
}

describe('magnetic snapping engine', () => {
  it('snaps the selection centre to the X = 0 axis within 2.5 mm', () => {
    const desired: Vec3 = [1.6, 40, 20];
    const result = snapPosition(desired, box(1.6, 40, 20), [], { gridMm: 5 });
    expect(result.snappedPosition[0]).toBeCloseTo(0, 9);
    expect(result.delta[0]).toBeCloseTo(-1.6, 9);
    expect(result.guides.some((g) => g.kind === 'center' && g.axis === 'x' && g.value === 0)).toBe(true);

    // Outside the threshold nothing attracts.
    const far = snapPosition([3.5, 40, 20], box(3.5, 40, 20), [], { gridMm: 10 });
    expect(far.snappedPosition[0]).toBeCloseTo(3.5, 9);
  });

  it('drops the selection bottom onto the floor Y = 0 within 2.5 mm', () => {
    // bottom = 1.8 -> snaps to 0.
    const desired: Vec3 = [40, 6.8, 20];
    const result = snapPosition(desired, box(40, 6.8, 20), [], { gridMm: 10 });
    expect(result.snappedPosition[1]).toBeCloseTo(5, 9); // whole box moves down by 1.8
    expect(result.delta[1]).toBeCloseTo(-1.8, 9);
    const guide = result.guides.find((g) => g.kind === 'floor');
    expect(guide?.axis).toBe('y');
    expect(guide?.value).toBe(0);
  });

  it('snaps sibling centres and outer edges on X', () => {
    const sibling = box(20, 20, 0);
    const centre = snapPosition([18.6, 40, 0], box(18.6, 40, 0), [sibling], { gridMm: 10 });
    expect(centre.snappedPosition[0]).toBeCloseTo(20, 9);
    expect(centre.guides.some((g) => g.kind === 'sibling' && g.value === 20)).toBe(true);

    // A moving left edge at 15.2 snaps to the sibling's right edge at 25? No: nearest is centre 20
    // (4.8 away) vs left edge 15 (0.2 away) -> left edge wins.
    const edge = snapPosition([10.2, 40, 0], box(10.2, 40, 0), [sibling], { gridMm: 10 });
    expect(edge.snappedPosition[0]).toBeCloseTo(10, 9); // moving min 5.2 -> sibling min 15? check below
  });

  it('snaps sibling centres and edges on every axis', () => {
    const sibling = box(30, 30, 30);
    const onY = snapPosition([100, 28.5, 100], box(100, 28.5, 100), [sibling], { gridMm: 10 });
    expect(onY.snappedPosition[1]).toBeCloseTo(30, 9);

    const onZ = snapPosition([100, 100, 31.2], box(100, 100, 31.2), [sibling], { gridMm: 10 });
    expect(onZ.snappedPosition[2]).toBeCloseTo(30, 9);
  });

  it('falls back to the 1 / 5 / 10 mm grid when no axis or sibling wins', () => {
    const one = snapPosition([11.6, 40, 7.2], box(11.6, 40, 7.2), [], { gridMm: 1 });
    expect(one.snappedPosition[0]).toBeCloseTo(12, 9);
    expect(one.snappedPosition[2]).toBeCloseTo(7, 9);

    const five = snapPosition([11.6, 40, 7.2], box(11.6, 40, 7.2), [], { gridMm: 5 });
    expect(five.snappedPosition[0]).toBeCloseTo(10, 9);

    const ten = snapPosition([11.6, 40, 7.2], box(11.6, 40, 7.2), [], { gridMm: 10 });
    expect(ten.snappedPosition[0]).toBeCloseTo(10, 9);
    expect(ten.guides.some((g) => g.kind === 'grid')).toBe(true);
  });

  it('bypasses every magnet when snapping is disabled', () => {
    const desired: Vec3 = [0.4, 0.4, 0.4];
    const result = snapPosition(desired, box(0.4, 0.4, 0.4), [box(0, 0, 0)], {
      snapEnabled: false,
    });
    expect(result.snappedPosition).toEqual(desired);
    expect(result.delta).toEqual([0, 0, 0]);
    expect(result.guides).toEqual([]);
  });

  it('emits hairline guides only for the axes that actually snapped', () => {
    const result = snapPosition([1, 30, 20], box(1, 30, 20), [], { gridMm: 10 });
    // X snaps to the centre axis, Y/Z are on the grid.
    expect(result.guides.map((g) => g.axis)).toEqual(['x', 'y', 'z']);
    for (const guide of result.guides) {
      expect(guide.start).toHaveLength(3);
      expect(guide.end).toHaveLength(3);
      expect(guide.start).not.toEqual(guide.end);
    }
  });

  it('snaps angles to 15° increments and leaves them alone when disabled', () => {
    expect(DEFAULT_ANGLE_STEP_DEG).toBe(15);
    expect(snapAngleDeg(22, true)).toBe(15);
    expect(snapAngleDeg(38, true)).toBe(45);
    expect(snapAngleDeg(-7, true)).toBe(0);
    expect(snapAngleDeg(22, false)).toBe(22);
    expect(snapAngleRad(0.3, true)).toBeCloseTo((15 * Math.PI) / 180, 9);
    expect(snapAngleRad(0.3, false)).toBeCloseTo(0.3, 9);
  });

  it('translates candidate bounds by a delta', () => {
    const b = box(0, 0, 0, 2);
    const moved = translateBounds(b, [3, -1, 4]);
    expect(moved.minX).toBe(1);
    expect(moved.maxY).toBe(1);
    expect(moved.minZ).toBe(2);
  });
});
