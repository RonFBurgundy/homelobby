import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TasteMapArtist, TasteMapGenre } from '@homelobby/shared';
import {
  DETAIL_ZOOM,
  MAX_ZOOM,
  MIN_ZOOM,
  TOP_LIGHTS,
  clampCamera,
  drawMap,
  fitCamera,
  genreBounds,
  hitTest,
  islandCamera,
  lightRadius,
  overviewKeys,
  placeLabels,
  toScreen,
  toWorld,
  visibleArtists,
  zoomAround,
  type DrawInput,
  type DrawnLabels,
  type MapViewport,
} from '../tasteMapRender';

const VIEW: MapViewport = { width: 400, height: 300, dpr: 2 };

function genre(name: string, x: number, y: number, radius = 100): TasteMapGenre {
  return { name, weight: 0.5, x, y, radius, liked: false };
}

function artist(key: string, x: number, y: number, over: Partial<TasteMapArtist> = {}): TasteMapArtist {
  return {
    key,
    name: key,
    genre: 'rock',
    x,
    y,
    weight: 0.5,
    owned: false,
    liked: false,
    reason: null,
    libraryArtistId: null,
    discoveryId: null,
    ...over,
  };
}

function input(artists: TasteMapArtist[], genres: TasteMapGenre[], labels?: DrawnLabels): DrawInput {
  const bounds = genreBounds(genres);
  const cam = fitCamera(bounds, VIEW);
  return {
    genres,
    artists,
    links: [],
    overview: overviewKeys(artists),
    selectedKey: null,
    selectedGenre: null,
    cam,
    fitScale: cam.scale,
    view: VIEW,
    sprites: [],
    hotSprites: [],
    textScale: 1,
    ...(labels ? { labelsOut: labels } : {}),
  };
}

describe('camera maths', () => {
  it('returns a default box for no genres and fits real islands inside the view', () => {
    expect(genreBounds([])).toEqual({ minX: -500, maxX: 500, minY: -500, maxY: 500 });
    const bounds = genreBounds([genre('a', 0, 0, 100), genre('b', 300, 0, 50)]);
    expect(bounds).toEqual({ minX: -100, maxX: 350, minY: -100, maxY: 100 });
    const cam = fitCamera(bounds, VIEW);
    const left = toScreen(cam, VIEW, bounds.minX, 0).sx;
    const right = toScreen(cam, VIEW, bounds.maxX, 0).sx;
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(VIEW.width);
  });

  it('round-trips world and screen coordinates', () => {
    const cam = { cx: 10, cy: -20, scale: 1.7 };
    const { sx, sy } = toScreen(cam, VIEW, 33, 44);
    const w = toWorld(cam, VIEW, sx, sy);
    expect(w.x).toBeCloseTo(33);
    expect(w.y).toBeCloseTo(44);
  });

  it('keeps the point under the cursor fixed while zooming', () => {
    const cam = { cx: 0, cy: 0, scale: 1 };
    const before = toWorld(cam, VIEW, 100, 80);
    const next = zoomAround(cam, VIEW, 100, 80, 2);
    const after = toWorld(next, VIEW, 100, 80);
    expect(next.scale).toBe(2);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it('clamps zoom to the allowed range and the centre to the bounds', () => {
    const bounds = { minX: -100, maxX: 100, minY: -50, maxY: 50 };
    expect(clampCamera({ cx: 0, cy: 0, scale: 1000 }, 1, bounds).scale).toBe(MAX_ZOOM);
    expect(clampCamera({ cx: 0, cy: 0, scale: 0.0001 }, 1, bounds).scale).toBe(MIN_ZOOM);
    const c = clampCamera({ cx: 999, cy: -999, scale: 1 }, 1, bounds);
    expect(c.cx).toBe(100);
    expect(c.cy).toBe(-50);
  });

  it('frames an island centred and at least at detail zoom', () => {
    const g = genre('jazz', 40, 60, 100);
    const cam = islandCamera(g, VIEW, 1);
    expect(cam.cx).toBe(40);
    expect(cam.cy).toBe(60);
    expect(cam.scale).toBeGreaterThanOrEqual(DETAIL_ZOOM);
  });
});

describe('overview and visibility', () => {
  it('keeps every owned artist plus only the strongest top lights', () => {
    const many = Array.from({ length: TOP_LIGHTS + 20 }, (_, i) => artist(`a${i}`, 0, 0, { weight: i / 1000 }));
    many.push(artist('mine', 0, 0, { owned: true, weight: 0 }));
    const keys = overviewKeys(many);
    expect(keys.has('mine')).toBe(true);
    expect(keys.has(`a${TOP_LIGHTS + 19}`)).toBe(true);
    expect(keys.has('a0')).toBe(false);
    expect(keys.size).toBe(TOP_LIGHTS + 1);
  });

  it('hides non-overview artists when zoomed out and shows them when zoomed in', () => {
    const genres = [genre('rock', 0, 0, 200)];
    const artists = [artist('near', 0, 0)];
    const base = input(artists, genres);
    const zoomedOut: DrawInput = { ...base, overview: new Set<string>() };
    expect(visibleArtists(zoomedOut)).toHaveLength(0);
    const zoomedIn: DrawInput = { ...zoomedOut, cam: { ...base.cam, scale: base.fitScale * DETAIL_ZOOM } };
    expect(visibleArtists(zoomedIn)).toHaveLength(1);
  });

  it('grows light radius with weight and caps the zoom contribution', () => {
    expect(lightRadius(1, 1)).toBeGreaterThan(lightRadius(0, 1));
    expect(lightRadius(0.5, 100)).toBeCloseTo(lightRadius(0.5, 5));
  });
});

describe('placeLabels', () => {
  it('keeps the higher priority label when two overlap and respects obstacles', () => {
    const kept = placeLabels([
      { key: 'low', x: 50, y: 10, w: 40, h: 10, priority: 1 },
      { key: 'high', x: 55, y: 12, w: 40, h: 10, priority: 5 },
      { key: 'far', x: 300, y: 10, w: 40, h: 10, priority: 0 },
    ]);
    expect(kept.has('high')).toBe(true);
    expect(kept.has('low')).toBe(false);
    expect(kept.has('far')).toBe(true);
    const blocked = placeLabels([{ key: 'x', x: 300, y: 10, w: 40, h: 10, priority: 1 }], 2, [
      { x: 290, y: 5, w: 30, h: 20 },
    ]);
    expect(blocked.size).toBe(0);
  });
});

describe('hitTest', () => {
  const genres = [genre('rock', 0, 0, 200)];

  it('picks the nearest light within reach and prefers it over the island', () => {
    const artists = [artist('a', 0, 0), artist('b', 10, 0)];
    const base = input(artists, genres);
    const at = toScreen(base.cam, VIEW, 0, 0);
    expect(hitTest(base, at.sx, at.sy)).toEqual({ kind: 'artist', key: 'a' });
  });

  it('gives touch a larger reach than a mouse', () => {
    const artists = [artist('a', 0, 0)];
    const base = input(artists, genres);
    const at = toScreen(base.cam, VIEW, 0, 0);
    const probeX = at.sx + 20;
    const mouse = hitTest(base, probeX, at.sy, 'mouse');
    const touch = hitTest(base, probeX, at.sy, 'touch');
    expect(touch).toEqual({ kind: 'artist', key: 'a' });
    expect(mouse).not.toEqual({ kind: 'artist', key: 'a' });
  });

  it('falls back to the island under the pointer and null on empty space', () => {
    const base = input([], genres);
    const centre = toScreen(base.cam, VIEW, 0, 0);
    expect(hitTest(base, centre.sx, centre.sy)).toEqual({ kind: 'genre', name: 'rock' });
    expect(hitTest(base, 0, 0)).toBeNull();
  });

  it('selects a drawn genre label when zoomed out and a drawn artist name when no light is near', () => {
    const labels: DrawnLabels = {
      artists: [{ key: 'a', x: 300, y: 250, w: 60, h: 12 }],
      genres: [{ name: 'rock', x: 10, y: 10, w: 80, h: 11 }],
    };
    const base = input([artist('a', 0, 0)], genres, labels);
    expect(hitTest(base, 40, 15)).toEqual({ kind: 'genre', name: 'rock' });
    expect(hitTest(base, 330, 255)).toEqual({ kind: 'artist', key: 'a' });
  });
});

interface RecordedDraw {
  arcRadii: number[];
  fillStyles: string[];
  globalAlphas: number[];
  imageAlphas?: number[];
}

function makeStubContext(recorded: RecordedDraw): CanvasRenderingContext2D {
  let currentAlpha = 1;
  let currentFill = '';
  const stub = {
    setTransform: () => undefined,
    clearRect: () => undefined,
    beginPath: () => undefined,
    arc: (_x: number, _y: number, r: number) => {
      recorded.arcRadii.push(r);
    },
    fill: () => {
      recorded.fillStyles.push(currentFill);
      recorded.globalAlphas.push(currentAlpha);
    },
    stroke: () => undefined,
    strokeText: () => undefined,
    fillText: () => undefined,
    drawImage: () => {
      recorded.imageAlphas?.push(currentAlpha);
    },
    measureText: (text: string) => ({ width: text.length * 7 }),
    get globalAlpha() {
      return currentAlpha;
    },
    set globalAlpha(value: number) {
      currentAlpha = value;
    },
    get fillStyle() {
      return currentFill;
    },
    set fillStyle(value: string) {
      currentFill = value;
    },
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: 'miter',
    textAlign: 'center',
    textBaseline: 'middle',
    font: '',
    globalCompositeOperation: 'source-over',
  };
  return stub as unknown as CanvasRenderingContext2D;
}

function parseRgbaAlpha(style: string): number {
  const match = /rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\)/.exec(style);
  return match ? Number(match[1]) : 1;
}

describe('drawMap timeTravel mode', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'Path2D',
      class {
        moveTo(): void {}
        lineTo(): void {}
      },
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shrinks and dims low-weight genre haze when timeTravel is true and keeps full radius when false', () => {
    const lowGenre: TasteMapGenre = { ...genre('ambient', 0, 0, 100), weight: 0.2 };
    const normalRecorded: RecordedDraw = { arcRadii: [], fillStyles: [], globalAlphas: [] };
    const travelRecorded: RecordedDraw = { arcRadii: [], fillStyles: [], globalAlphas: [] };

    const base = input([], [lowGenre]);
    drawMap(makeStubContext(normalRecorded), { ...base, timeTravel: false });
    drawMap(makeStubContext(travelRecorded), { ...base, timeTravel: true });

    const expectedFullRadius = lowGenre.radius * base.cam.scale;
    expect(normalRecorded.arcRadii[0]).toBeCloseTo(expectedFullRadius);
    expect(travelRecorded.arcRadii[0]).toBeLessThan(normalRecorded.arcRadii[0]!);

    expect(travelRecorded.arcRadii[0]).toBeCloseTo(expectedFullRadius * (0.35 + 0.65 * 0.2));

    const normalFillAlpha = parseRgbaAlpha(normalRecorded.fillStyles[0] ?? '');
    const travelFillAlpha = parseRgbaAlpha(travelRecorded.fillStyles[0] ?? '');
    expect(travelFillAlpha).toBeLessThan(normalFillAlpha);
    expect(travelFillAlpha).toBeCloseTo(normalFillAlpha * (0.25 + 0.75 * 0.2));
  });

  it('draws owned artist lights at the same alpha in time travel and normal mode', () => {
    const sprite = { width: 1024 } as unknown as HTMLCanvasElement;
    const owned = artist('a', 0, 0, { owned: true, weight: 0.5 });
    const base = { ...input([owned], [genre('rock', 0, 0, 100)]), sprites: [sprite], hotSprites: [sprite] };
    const normalRecorded: RecordedDraw = { arcRadii: [], fillStyles: [], globalAlphas: [], imageAlphas: [] };
    const travelRecorded: RecordedDraw = { arcRadii: [], fillStyles: [], globalAlphas: [], imageAlphas: [] };
    drawMap(makeStubContext(normalRecorded), { ...base, timeTravel: false });
    drawMap(makeStubContext(travelRecorded), { ...base, timeTravel: true });
    expect(normalRecorded.imageAlphas).toHaveLength(1);
    expect(travelRecorded.imageAlphas).toEqual(normalRecorded.imageAlphas);
    expect(normalRecorded.imageAlphas?.[0]).toBeCloseTo(0.3 + 0.7 * 0.5);
  });
});
