import type { VehicleClass, VehicleMixPresetId } from '../core/types';

export interface VehicleSpec {
  cls: VehicleClass;
  name: string;
  length: number;
  width: number;
  maxSpeedMs: number;
  maxAccel: number;
  comfortDecel: number;
  /** Factor multiplied against road speed limit (some drivers slightly faster/slower) */
  speedCompliance: number;
  colors: string[];
  bodyStyle: 'car' | 'suv' | 'sport' | 'moto' | 'van' | 'bus' | 'truck' | 'semi';
}

export const VEHICLE_SPECS: Record<VehicleClass, VehicleSpec> = {
  compact: {
    cls: 'compact',
    name: 'Hatchback',
    length: 4.1,
    width: 1.85,
    maxSpeedMs: 36,
    maxAccel: 2.8,
    comfortDecel: 3.4,
    speedCompliance: 1.0,
    colors: ['#E8E3D5', '#688EA3', '#C96F40', '#5E8C74', '#D9A84E', '#8E7F9B'],
    bodyStyle: 'car',
  },
  sedan: {
    cls: 'sedan',
    name: 'Sedan',
    length: 4.7,
    width: 1.92,
    maxSpeedMs: 42,
    maxAccel: 3.0,
    comfortDecel: 3.5,
    speedCompliance: 1.04,
    colors: ['#F2EFE9', '#3D4B56', '#7A8C99', '#A85243', '#496E68', '#C6B79E'],
    bodyStyle: 'car',
  },
  suv: {
    cls: 'suv',
    name: 'SUV Keluarga',
    length: 5.0,
    width: 2.08,
    maxSpeedMs: 40,
    maxAccel: 2.6,
    comfortDecel: 3.2,
    speedCompliance: 1.0,
    colors: ['#323E47', '#E5E0D5', '#4E6B5E', '#8A6E57', '#55697A'],
    bodyStyle: 'suv',
  },
  sport: {
    cls: 'sport',
    name: 'Coupe Sport',
    length: 4.5,
    width: 2.0,
    maxSpeedMs: 52,
    maxAccel: 4.1,
    comfortDecel: 4.4,
    speedCompliance: 1.15,
    colors: ['#C94C3E', '#D89B2B', '#2F6E7A', '#EAE6DC', '#3A434D'],
    bodyStyle: 'sport',
  },
  motorcycle: {
    cls: 'motorcycle',
    name: 'Sepeda Motor',
    length: 2.35,
    width: 0.96,
    maxSpeedMs: 34,
    maxAccel: 3.6,
    comfortDecel: 4.0,
    speedCompliance: 1.06,
    colors: ['#C75842', '#33424E', '#3E7A6A', '#D6A13B', '#E5E2DA'],
    bodyStyle: 'moto',
  },
  van: {
    cls: 'van',
    name: 'Van Logistik',
    length: 5.6,
    width: 2.15,
    maxSpeedMs: 33,
    maxAccel: 2.1,
    comfortDecel: 2.9,
    speedCompliance: 0.94,
    colors: ['#F0EDE6', '#D9D2C5', '#5C7B8C', '#C48A47'],
    bodyStyle: 'van',
  },
  bus: {
    cls: 'bus',
    name: 'Bus Kota',
    length: 10.6,
    width: 2.5,
    maxSpeedMs: 28,
    maxAccel: 1.5,
    comfortDecel: 2.4,
    speedCompliance: 0.86,
    colors: ['#2F6B60', '#C96F40', '#3C6E91', '#D09634'],
    bodyStyle: 'bus',
  },
  truck: {
    cls: 'truck',
    name: 'Truk Box',
    length: 7.4,
    width: 2.42,
    maxSpeedMs: 29,
    maxAccel: 1.65,
    comfortDecel: 2.5,
    speedCompliance: 0.88,
    colors: ['#EDEAE2', '#D8C9B0', '#7B8F9A', '#B8764D'],
    bodyStyle: 'truck',
  },
  semi: {
    cls: 'semi',
    name: 'Truk Kontainer',
    length: 12.8,
    width: 2.58,
    maxSpeedMs: 27,
    maxAccel: 1.25,
    comfortDecel: 2.1,
    speedCompliance: 0.82,
    colors: ['#4C6B7A', '#A85844', '#4B7462', '#C29346', '#69727A'],
    bodyStyle: 'semi',
  },
};

export interface VehicleMixPreset {
  id: VehicleMixPresetId;
  name: string;
  description: string;
  weights: Record<VehicleClass, number>;
}

export const VEHICLE_MIX_PRESETS: Record<VehicleMixPresetId, VehicleMixPreset> = {
  balanced: {
    id: 'balanced',
    name: 'Seimbang',
    description: 'Campuran mobil, motor, bus, dan logistik harian.',
    weights: {
      compact: 24,
      sedan: 22,
      suv: 16,
      sport: 5,
      motorcycle: 16,
      van: 7,
      bus: 4,
      truck: 4,
      semi: 2,
    },
  },
  commuter: {
    id: 'commuter',
    name: 'Komuter Kota',
    description: 'Dominasi mobil pribadi, bus kota, dan sepeda motor.',
    weights: {
      compact: 28,
      sedan: 26,
      suv: 16,
      sport: 4,
      motorcycle: 14,
      van: 3,
      bus: 8,
      truck: 1,
      semi: 0,
    },
  },
  logistics: {
    id: 'logistics',
    name: 'Logistik & Kargo',
    description: 'Banyak van pengiriman, truk box, dan kontainer.',
    weights: {
      compact: 8,
      sedan: 8,
      suv: 6,
      sport: 1,
      motorcycle: 6,
      van: 24,
      bus: 3,
      truck: 26,
      semi: 18,
    },
  },
  express: {
    id: 'express',
    name: 'Ekspres & Sport',
    description: 'Sedan cepat, SUV, dan mobil sport untuk koridor tol.',
    weights: {
      compact: 14,
      sedan: 30,
      suv: 24,
      sport: 20,
      motorcycle: 4,
      van: 4,
      bus: 2,
      truck: 2,
      semi: 0,
    },
  },
  scooter_city: {
    id: 'scooter_city',
    name: 'Ramai Motor',
    description: 'Nuansa jalanan Nusantara yang ramai sepeda motor.',
    weights: {
      compact: 16,
      sedan: 12,
      suv: 9,
      sport: 2,
      motorcycle: 46,
      van: 6,
      bus: 5,
      truck: 3,
      semi: 1,
    },
  },
};

export const VEHICLE_MIX_ORDER: VehicleMixPresetId[] = [
  'balanced',
  'commuter',
  'logistics',
  'express',
  'scooter_city',
];

export function pickVehicleClass(
  presetId: VehicleMixPresetId,
  rng: () => number = Math.random,
): VehicleClass {
  const weights = VEHICLE_MIX_PRESETS[presetId]?.weights ?? VEHICLE_MIX_PRESETS.balanced.weights;
  let total = 0;
  const entries = Object.entries(weights) as [VehicleClass, number][];
  for (const [, w] of entries) total += Math.max(0, w);
  if (total <= 0) return 'sedan';

  let r = rng() * total;
  for (const [cls, w] of entries) {
    r -= Math.max(0, w);
    if (r <= 0) return cls;
  }
  return 'sedan';
}

export function pickVehicleColor(spec: VehicleSpec, rng: () => number = Math.random): string {
  return spec.colors[Math.floor(rng() * spec.colors.length)] ?? '#E8E3D5';
}
