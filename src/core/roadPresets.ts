import type { RoadDecorConfig, RoadPresetId } from './types';

export interface RoadPresetSpec {
  id: RoadPresetId;
  name: string;
  shortName: string;
  subtitle: string;
  forwardLanes: number;
  backwardLanes: number;
  laneWidth: number;
  medianWidth: number;
  shoulderWidth: number;
  sidewalkWidth: number;
  defaultSpeedKmh: number;
  surfaceStyle: 'asphalt' | 'highway' | 'cobble';
  defaultDecor: RoadDecorConfig;
}

export const ROAD_PRESETS: Record<RoadPresetId, RoadPresetSpec> = {
  oneway_1: {
    id: 'oneway_1',
    name: '1 Lajur (1 Arah)',
    shortName: '1 Lajur',
    subtitle: 'Satuan lajur fleksibel',
    forwardLanes: 1,
    backwardLanes: 0,
    laneWidth: 3.7,
    medianWidth: 0,
    shoulderWidth: 0.75,
    sidewalkWidth: 1.5,
    defaultSpeedKmh: 50,
    surfaceStyle: 'asphalt',
    defaultDecor: {
      sidewalks: true,
      streetLights: false,
      roadsideTrees: false,
      crosswalks: true,
      medianTrees: false,
    },
  },
  oneway_2: {
    id: 'oneway_2',
    name: '2 Lajur (1 Arah)',
    shortName: '2 Lajur →',
    subtitle: 'Arteri satu arah',
    forwardLanes: 2,
    backwardLanes: 0,
    laneWidth: 3.6,
    medianWidth: 0,
    shoulderWidth: 0.85,
    sidewalkWidth: 1.8,
    defaultSpeedKmh: 60,
    surfaceStyle: 'asphalt',
    defaultDecor: {
      sidewalks: true,
      streetLights: true,
      roadsideTrees: false,
      crosswalks: true,
      medianTrees: false,
    },
  },
  twoway_1x1: {
    id: 'twoway_1x1',
    name: '2 Arah (1+1)',
    shortName: '2 Arah',
    subtitle: 'Jalan kota standar',
    forwardLanes: 1,
    backwardLanes: 1,
    laneWidth: 3.6,
    medianWidth: 0.35,
    shoulderWidth: 0.85,
    sidewalkWidth: 1.9,
    defaultSpeedKmh: 50,
    surfaceStyle: 'asphalt',
    defaultDecor: {
      sidewalks: true,
      streetLights: true,
      roadsideTrees: true,
      crosswalks: true,
      medianTrees: false,
    },
  },
  twoway_2x2: {
    id: 'twoway_2x2',
    name: 'Boulevard (2+2)',
    shortName: '2+2 Lajur',
    subtitle: '4 lajur bermedian',
    forwardLanes: 2,
    backwardLanes: 2,
    laneWidth: 3.6,
    medianWidth: 2.2,
    shoulderWidth: 0.9,
    sidewalkWidth: 2.2,
    defaultSpeedKmh: 70,
    surfaceStyle: 'asphalt',
    defaultDecor: {
      sidewalks: true,
      streetLights: true,
      roadsideTrees: true,
      crosswalks: true,
      medianTrees: true,
    },
  },
  highway_3x3: {
    id: 'highway_3x3',
    name: 'Jalan Tol (3+3)',
    shortName: 'Tol 3+3',
    subtitle: '6 lajur kecepatan tinggi',
    forwardLanes: 3,
    backwardLanes: 3,
    laneWidth: 3.8,
    medianWidth: 2.0,
    shoulderWidth: 1.8,
    sidewalkWidth: 0,
    defaultSpeedKmh: 100,
    surfaceStyle: 'highway',
    defaultDecor: {
      sidewalks: false,
      streetLights: true,
      roadsideTrees: false,
      crosswalks: false,
      medianTrees: false,
    },
  },
  avenue_cobble: {
    id: 'avenue_cobble',
    name: 'Jalan Taman (1+1)',
    shortName: 'Taman',
    subtitle: 'Paving tenang & asri',
    forwardLanes: 1,
    backwardLanes: 1,
    laneWidth: 3.25,
    medianWidth: 0.2,
    shoulderWidth: 0.6,
    sidewalkWidth: 2.2,
    defaultSpeedKmh: 35,
    surfaceStyle: 'cobble',
    defaultDecor: {
      sidewalks: true,
      streetLights: true,
      roadsideTrees: true,
      crosswalks: true,
      medianTrees: false,
    },
  },
};

export const ROAD_PRESET_ORDER: RoadPresetId[] = [
  'oneway_1',
  'oneway_2',
  'twoway_1x1',
  'twoway_2x2',
  'highway_3x3',
  'avenue_cobble',
];

/**
 * Total paved asphalt width (excluding sidewalks).
 */
export function getRoadAsphaltWidth(preset: RoadPresetSpec): number {
  const lanes = preset.forwardLanes + preset.backwardLanes;
  return lanes * preset.laneWidth + preset.medianWidth + preset.shoulderWidth * 2;
}

/**
 * Total corridor width including sidewalks (when enabled).
 */
export function getRoadTotalWidth(preset: RoadPresetSpec, sidewalksEnabled: boolean): number {
  const base = getRoadAsphaltWidth(preset);
  return sidewalksEnabled ? base + preset.sidewalkWidth * 2 : base;
}

/**
 * Lateral offsets (along right-normal of segment start->end) for forward and backward lanes.
 * Index 0 is always innermost (closest to centerline/median) for two-way roads,
 * or leftmost-to-rightmost for one-way roads.
 */
export function getLaneLateralOffsets(
  preset: RoadPresetSpec,
  drivingSide: 'left' | 'right',
): { forward: number[]; backward: number[] } {
  const forward: number[] = [];
  const backward: number[] = [];

  if (preset.backwardLanes === 0) {
    // One-way: centered symmetrically around 0
    const n = preset.forwardLanes;
    for (let i = 0; i < n; i++) {
      const offset = (i - (n - 1) / 2) * preset.laneWidth;
      forward.push(offset);
    }
    return { forward, backward };
  }

  // Two-way: forward lanes sit on drivingSide relative to forward tangent
  const sideSign = drivingSide === 'left' ? -1 : 1;
  for (let i = 0; i < preset.forwardLanes; i++) {
    forward.push(sideSign * (preset.medianWidth * 0.5 + (i + 0.5) * preset.laneWidth));
  }
  for (let j = 0; j < preset.backwardLanes; j++) {
    backward.push(-sideSign * (preset.medianWidth * 0.5 + (j + 0.5) * preset.laneWidth));
  }
  return { forward, backward };
}
