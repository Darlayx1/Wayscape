import { describe, expect, it } from 'vitest';
import {
  compileRoadGraph,
  computeDestinationProbabilities,
  findLanePathToNode,
} from '../src/core/roadGraph';
import { createWorldFromTemplate } from '../src/core/starterWorlds';
import { createEmptyWorld, WorldManager } from '../src/core/worldManager';

describe('Road Lane Graph & Portals', () => {
  it('builds one-way 1-lane road with distinct Spawn Portal at start and Destination Portal at end', () => {
    const wm = new WorldManager(createEmptyWorld('Test One-Way', 'left'));
    const seg = wm.addRoad({ x: -80, y: 0 }, { x: 80, y: 0 }, 'oneway_1');
    expect(seg).not.toBeNull();

    const graph = compileRoadGraph(wm.getWorld());
    const startPortal = graph.portals.get(seg!.startNodeId);
    const endPortal = graph.portals.get(seg!.endNodeId);

    expect(startPortal?.isSpawn).toBe(true);
    expect(startPortal?.isDestination).toBe(false);
    expect(endPortal?.isSpawn).toBe(false);
    expect(endPortal?.isDestination).toBe(true);

    const chances = computeDestinationProbabilities(graph, seg!.startNodeId);
    expect(chances).toHaveLength(1);
    expect(chances[0].nodeId).toBe(seg!.endNodeId);
    expect(chances[0].probability).toBeCloseTo(1, 5);
  });

  it('respects left-hand vs right-hand lane positioning on two-way roads', () => {
    const leftMgr = new WorldManager(createEmptyWorld('Left', 'left'));
    const sL = leftMgr.addRoad({ x: -60, y: 0 }, { x: 60, y: 0 }, 'twoway_1x1')!;
    const gL = compileRoadGraph(leftMgr.getWorld());
    const fLaneL = gL.lanes.get(`${sL.id}:f:0`)!;
    // Moving East in Y-down coordinates: Left side is negative Y
    expect(fLaneL.polyline.points[0].y).toBeLessThan(0);

    const rightMgr = new WorldManager(createEmptyWorld('Right', 'right'));
    const sR = rightMgr.addRoad({ x: -60, y: 0 }, { x: 60, y: 0 }, 'twoway_1x1')!;
    const gR = compileRoadGraph(rightMgr.getWorld());
    const fLaneR = gR.lanes.get(`${sR.id}:f:0`)!;
    // Moving East in Y-down coordinates: Right side is positive Y
    expect(fLaneR.polyline.points[0].y).toBeGreaterThan(0);
  });

  it('computes normalized destination probabilities from destinationWeight across branched roads', () => {
    const world = createWorldFromTemplate('garden_town', 'Prob Test', 'left');
    // Set explicit weights on East (80), North (20), South (0)
    const east = world.nodes.find((n) => n.id === 'n_east')!;
    const north = world.nodes.find((n) => n.id === 'n_north')!;
    const south = world.nodes.find((n) => n.id === 'n_south')!;
    const ne = world.nodes.find((n) => n.id === 'n_ne')!;
    east.portal.destinationWeight = 80;
    north.portal.destinationWeight = 20;
    south.portal.destinationWeight = 0;
    ne.portal.destinationWeight = 0;

    const graph = compileRoadGraph(world);
    const chances = computeDestinationProbabilities(graph, 'n_west');
    const eastChance = chances.find((c) => c.nodeId === 'n_east')!;
    const northChance = chances.find((c) => c.nodeId === 'n_north')!;
    const southChance = chances.find((c) => c.nodeId === 'n_south')!;

    expect(eastChance.probability).toBeCloseTo(0.8, 3);
    expect(northChance.probability).toBeCloseTo(0.2, 3);
    expect(southChance.probability).toBeCloseTo(0, 3);

    // Route exists from West outgoing lane to East portal
    const westPortal = graph.portals.get('n_west')!;
    const route = findLanePathToNode(graph, westPortal.outgoingLaneIds[0], 'n_east');
    expect(route).not.toBeNull();
    expect(route!.length).toBeGreaterThanOrEqual(3);
  });
});
