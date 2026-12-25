import { describe, expect, it } from 'vitest';
import { createEmptyWorld, WorldManager } from '../src/core/worldManager';
import { validateWorldJson } from '../src/storage/worldStorage';

describe('WorldManager, Map Expansion & Undo/Redo', () => {
  it('expands playable map bounds freely in any direction and supports Undo/Redo', () => {
    const wm = new WorldManager(createEmptyWorld('Expand Test', 'left'));
    const origW = wm.getWorld().bounds.maxX - wm.getWorld().bounds.minX;
    const origH = wm.getWorld().bounds.maxY - wm.getWorld().bounds.minY;

    wm.expandBounds('east', 120);
    wm.expandBounds('north', 80);

    expect(wm.getWorld().bounds.maxX - wm.getWorld().bounds.minX).toBe(origW + 120);
    expect(wm.getWorld().bounds.maxY - wm.getWorld().bounds.minY).toBe(origH + 80);

    expect(wm.undo()).toBe(true);
    expect(wm.getWorld().bounds.maxY - wm.getWorld().bounds.minY).toBe(origH);

    expect(wm.redo()).toBe(true);
    expect(wm.getWorld().bounds.maxY - wm.getWorld().bounds.minY).toBe(origH + 80);
  });

  it('automatically splits an existing road segment when a new road connects to its midpoint', () => {
    const wm = new WorldManager(createEmptyWorld('Split Test', 'left'));
    wm.addRoad({ x: -100, y: 0 }, { x: 100, y: 0 }, 'twoway_1x1');
    expect(wm.getWorld().segments).toHaveLength(1);
    expect(wm.getWorld().nodes).toHaveLength(2);

    // Connect a perpendicular road starting right at (0, 0)
    wm.addRoad({ x: 0, y: 0 }, { x: 0, y: 80 }, 'twoway_1x1');
    expect(wm.getWorld().segments).toHaveLength(3);
    expect(wm.getWorld().nodes).toHaveLength(4);
  });

  it('auto-beautifies open terrain and validates serialized world JSON cleanly', () => {
    const wm = new WorldManager(createEmptyWorld('Beautify Test', 'left'));
    const added = wm.autoBeautify(15);
    expect(added).toBeGreaterThan(0);
    expect(wm.getWorld().props.length).toBe(added);

    const parsed = validateWorldJson(JSON.parse(JSON.stringify(wm.getWorld())));
    expect(parsed).not.toBeNull();
    expect(parsed!.name).toBe('Beautify Test');
    expect(parsed!.props.length).toBe(added);
    expect(validateWorldJson({ invalid: true })).toBeNull();
  });
});
