import { clamp, smoothstep } from '../core/math';
import type { TrafficCurveConfig, TrafficCurvePresetId, WeatherType } from '../core/types';

export interface TrafficCurvePresetInfo {
  id: TrafficCurvePresetId;
  name: string;
  description: string;
  /** 12 points for hours: 0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22 */
  points: number[];
}

export const TRAFFIC_CURVE_PRESETS: Record<
  Exclude<TrafficCurvePresetId, 'custom'>,
  TrafficCurvePresetInfo
> = {
  balanced: {
    id: 'balanced',
    name: 'Kota Seimbang',
    description: 'Puncak pagi & sore natural, malam tenang.',
    points: [0.25, 0.18, 0.25, 0.72, 1.55, 1.05, 1.15, 1.0, 1.38, 1.72, 1.05, 0.52],
  },
  rush_hour: {
    id: 'rush_hour',
    name: 'Jam Sibuk Ekstrem',
    description: 'Lonjakan komuter sangat padat di jam 08:00 & 18:00.',
    points: [0.15, 0.12, 0.18, 0.85, 2.25, 1.15, 1.1, 0.95, 1.65, 2.35, 1.1, 0.35],
  },
  quiet_town: {
    id: 'quiet_town',
    name: 'Kota Tenang',
    description: 'Arus santai sepanjang hari, sangat sepi di malam hari.',
    points: [0.15, 0.12, 0.15, 0.45, 0.85, 0.95, 0.9, 0.85, 0.95, 0.88, 0.55, 0.25],
  },
  constant: {
    id: 'constant',
    name: 'Konstan (1.0×)',
    description: 'Intensitas spawn stabil tanpa pengaruh jam.',
    points: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  },
};

export function getPresetCurvePoints(presetId: Exclude<TrafficCurvePresetId, 'custom'>): number[] {
  return [...TRAFFIC_CURVE_PRESETS[presetId].points];
}

/**
 * Smooth periodic Catmull-Rom interpolation across the 12 two-hour slots of the 24-hour day.
 */
export function evaluateTrafficCurve(curve: TrafficCurveConfig, hourOfDay: number): number {
  const pts = curve.points;
  if (!pts || pts.length === 0) return 1;
  const n = pts.length; // 12
  const wrappedHour = ((hourOfDay % 24) + 24) % 24;
  const scaled = (wrappedHour / 24) * n;
  const i1 = Math.floor(scaled) % n;
  const t = scaled - Math.floor(scaled);

  const i0 = (i1 - 1 + n) % n;
  const i2 = (i1 + 1) % n;
  const i3 = (i1 + 2) % n;

  const p0 = pts[i0];
  const p1 = pts[i1];
  const p2 = pts[i2];
  const p3 = pts[i3];

  const t2 = t * t;
  const t3 = t2 * t;

  const val =
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3);

  return clamp(val, 0.08, 2.6);
}

/**
 * Format fractional hour (e.g., 8.5 -> "08:30").
 */
export function formatGameTime(hourOfDay: number): string {
  const wrapped = ((hourOfDay % 24) + 24) % 24;
  const hh = Math.floor(wrapped);
  const mm = Math.floor((wrapped - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/**
 * Indonesian descriptive label for the current hour of day.
 */
export function getTimePhaseLabel(hourOfDay: number): string {
  const h = ((hourOfDay % 24) + 24) % 24;
  if (h < 5) return 'Dini Hari';
  if (h < 7) return 'Fajar';
  if (h < 10) return 'Jam Sibuk Pagi';
  if (h < 15) return 'Siang Cerah';
  if (h < 17) return 'Sore';
  if (h < 19.5) return 'Senja • Jam Sibuk';
  return 'Malam';
}

/**
 * Darkness factor in [0, 1] where 0 = bright daylight and 1 = full night.
 */
export function getNightFactor(hourOfDay: number): number {
  const h = ((hourOfDay % 24) + 24) % 24;
  if (h >= 7.5 && h <= 17.0) return 0;
  if (h > 17.0 && h < 20.0) return smoothstep(17.0, 20.0, h);
  if (h >= 20.0 || h <= 4.8) return 1;
  return 1 - smoothstep(4.8, 7.5, h);
}

/**
 * Sunset/sunrise warm golden-hour intensity in [0, 1].
 */
export function getGoldenHourFactor(hourOfDay: number): number {
  const h = ((hourOfDay % 24) + 24) % 24;
  const dawn = Math.exp(-(((h - 6.1) / 1.1) ** 2));
  const dusk = Math.exp(-(((h - 18.0) / 1.15) ** 2));
  return clamp(Math.max(dawn, dusk), 0, 1);
}

export function getWeatherSpeedFactor(weather: WeatherType): number {
  switch (weather) {
    case 'rain':
      return 0.84;
    case 'cloudy':
      return 0.96;
    case 'clear':
    default:
      return 1.0;
  }
}

export function getWeatherLabel(weather: WeatherType): string {
  switch (weather) {
    case 'clear':
      return 'Cerah';
    case 'cloudy':
      return 'Berawan';
    case 'rain':
      return 'Hujan Rintik';
  }
}

export function shouldHeadlightsBeOn(hourOfDay: number, weather: WeatherType): boolean {
  return getNightFactor(hourOfDay) > 0.32 || weather === 'rain';
}
