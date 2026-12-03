import * as THREE from 'three';

const D2R = Math.PI / 180;
const MAX_LAT = 85.05112878;

export interface ImagerySource {
  /** URL template with {z}, {x}, {y}. */
  url: string;
  maxZoom: number;
  attribution: string;
}

/**
 * Sentinel-2 cloudless 2025 mosaic by EOX (10 m per pixel, cloud-free). Licence: CC BY-NC-SA 4.0,
 * which allows this free, non-commercial game. For commercial use, switch to the 2016 layer
 * ('s2cloudless_3857', CC BY 4.0) or obtain a licence from EOX.
 */
export const IMAGERY: ImagerySource = {
  url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg',
  maxZoom: 15,
  attribution: 'Imagery: Sentinel-2 cloudless 2025 by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2025), CC BY-NC-SA 4.0',
};

const tile2lon = (x: number, z: number) => (x / 2 ** z) * 360 - 180;
const tile2lat = (y: number, z: number) => {
  const n = Math.PI - (2 * Math.PI * y) / 2 ** z;
  return Math.atan(Math.sinh(n)) / D2R;
};
function toXYZ(lon: number, lat: number, r = 1) {
  const la = lat * D2R, lo = lon * D2R;
  return [r * Math.cos(la) * Math.sin(lo), r * Math.sin(la), r * Math.cos(la) * Math.cos(lo)];
}

interface Tile {
  key: string; z: number; x: number; y: number;
  tex: THREE.Texture | null;
  state: 'idle' | 'loading' | 'ready' | 'failed';
  geo: THREE.BufferGeometry | null;
  used: number;
}

const VERT = `uniform vec4 uRect; uniform vec3 uLight; varying vec2 vUv; varying float vL;
  void main(){ vUv = uRect.xy + uv * uRect.zw; vL = 0.82 + 0.22 * max(dot(normalize(position), uLight), 0.0);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FRAG = `uniform sampler2D uMap; varying vec2 vUv; varying float vL;
  void main(){ vec3 c = texture2D(uMap, vUv).rgb; gl_FragColor = vec4(c * vL, 1.0); }`;

/** Satellite imagery on the sphere, loaded tile by tile at the detail the view needs. */
export class TileLayer {
  private tiles = new Map<string, Tile>();
  private group = new THREE.Group();
  private pool: THREE.Mesh[] = [];
  private loading = 0;
  private loadedCount = 0;
  private failedCount = 0;
  /** Called once if imagery cannot be loaded at all (e.g. the host is blocked). */
  onBlocked: () => void = () => {};
  private frameNo = 0;
  private loader = new THREE.TextureLoader();
  light = new THREE.Vector3(0, 0, 1);
  onLoad: () => void = () => {};

  constructor(scene: THREE.Scene, private src: ImagerySource, private maxAnisotropy: number) {
    this.loader.setCrossOrigin('anonymous');
    this.group.renderOrder = 1;
    scene.add(this.group);
    // Load the whole world at low detail first, so there is always something to show.
    for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) this.request(this.get(2, x, y), true);
  }

  private get(z: number, x: number, y: number): Tile {
    const key = `${z}/${x}/${y}`;
    let t = this.tiles.get(key);
    if (!t) { t = { key, z, x, y, tex: null, state: 'idle', geo: null, used: 0 }; this.tiles.set(key, t); }
    return t;
  }

  private request(t: Tile, urgent = false) {
    if (t.state !== 'idle' || (!urgent && this.loading >= 8)) return;
    t.state = 'loading';
    this.loading++;
    const url = this.src.url.replace('{z}', String(t.z)).replace('{x}', String(t.x)).replace('{y}', String(t.y));
    this.loader.load(url, (tex) => {
      tex.anisotropy = this.maxAnisotropy;
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      t.tex = tex; t.state = 'ready'; this.loading--; this.loadedCount++; this.onLoad();
    }, undefined, () => { t.state = 'failed'; this.loading--; if (++this.failedCount === 6 && !this.loadedCount) this.onBlocked(); });
  }

  private geometry(t: Tile): THREE.BufferGeometry {
    if (t.geo) return t.geo;
    const N = t.z < 6 ? 24 : 12;
    const lon0 = tile2lon(t.x, t.z), lon1 = tile2lon(t.x + 1, t.z);
    const pos = new Float32Array((N + 1) * (N + 1) * 3), uv = new Float32Array((N + 1) * (N + 1) * 2);
    let k = 0;
    for (let j = 0; j <= N; j++) {
      // Rows are evenly spaced in Mercator, so texture rows map linearly.
      const lat = tile2lat(t.y + j / N, t.z);
      for (let i = 0; i <= N; i++) {
        const p = toXYZ(lon0 + ((lon1 - lon0) * i) / N, lat);
        pos.set(p, k * 3); uv.set([i / N, 1 - j / N], k * 2); k++;
      }
    }
    const idx: number[] = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    t.geo = g;
    return g;
  }

  /**
   * Choose and draw the tiles for this camera. `viewH` is the drawing-buffer height in device
   * pixels; a tile is split once it would be shown at more than twice its native 256 px.
   */
  update(camera: THREE.PerspectiveCamera, viewH: number) {
    this.frameNo++;
    const cam = camera.position;
    const dist = cam.length();
    const camDir = cam.clone().normalize();
    const horizon = Math.acos(Math.min(1, 1 / dist)); // angle from the sub-camera point to the horizon
    const pxPerRad = viewH / 2 / Math.tan((camera.fov * D2R) / 2);
    const draw: { t: Tile; src: Tile }[] = [];
    let pending = false;

    const visit = (z: number, x: number, y: number) => {
      const lon0 = tile2lon(x, z), lon1 = tile2lon(x + 1, z);
      const lat0 = tile2lat(y + 1, z), lat1 = tile2lat(y, z);
      const cLon = (lon0 + lon1) / 2, cLat = (lat0 + lat1) / 2;
      const c = new THREE.Vector3(...toXYZ(cLon, cLat));
      // Angular radius of the tile (half its diagonal).
      const corner = new THREE.Vector3(...toXYZ(lon0, lat1));
      const radius = c.angleTo(corner);
      if (c.angleTo(camDir) - radius > horizon + 0.02) return; // behind the globe
      // Rough on-screen size of the tile.
      const d = c.distanceTo(cam);
      const sizePx = ((lat1 - lat0) * D2R / d) * pxPerRad;
      if (z < 3 || (sizePx > 512 && z < this.src.maxZoom)) {
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) visit(z + 1, x * 2 + dx, y * 2 + dy);
        return;
      }
      const t = this.get(z, x, y);
      t.used = this.frameNo;
      if (t.state !== 'ready') {
        // Get a coarse version on screen quickly: request an ancestor three levels up first.
        if (z > 5) { const a = this.get(z - 3, x >> 3, y >> 3); a.used = this.frameNo; this.request(a, a.state === 'idle' && this.loading < 12); }
        this.request(t);
        pending = true;
      }
      // Fall back to the nearest loaded ancestor while this tile loads.
      let src: Tile | undefined = t;
      let az = z, ax = x, ay = y;
      while (src && src.state !== 'ready' && az > 0) {
        az--; ax >>= 1; ay >>= 1;
        src = this.tiles.get(`${az}/${ax}/${ay}`);
      }
      if (src && src.state === 'ready') { src.used = this.frameNo; draw.push({ t, src }); }
    };
    for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) visit(2, x, y);

    // Draw.
    while (this.pool.length < draw.length) {
      const m = new THREE.Mesh(undefined, new THREE.ShaderMaterial({
        uniforms: { uMap: { value: null }, uRect: { value: new THREE.Vector4() }, uLight: { value: this.light } },
        vertexShader: VERT, fragmentShader: FRAG, depthWrite: false,
      }));
      m.frustumCulled = false;
      m.renderOrder = 1;
      this.pool.push(m);
      this.group.add(m);
    }
    this.pool.forEach((m, i) => {
      const item = draw[i];
      m.visible = !!item;
      if (!item) return;
      const { t, src } = item;
      const mat = m.material as THREE.ShaderMaterial;
      m.geometry = this.geometry(t);
      mat.uniforms.uMap.value = src.tex;
      const s = 2 ** (t.z - src.z);
      // Sub-rectangle of the ancestor's texture that covers this tile (v runs bottom-up).
      const ox = t.x - src.x * s, oy = t.y - src.y * s;
      (mat.uniforms.uRect.value as THREE.Vector4).set(ox / s, 1 - (oy + 1) / s, 1 / s, 1 / s);
    });

    // Forget tiles not used for a while (keep about 260 textures).
    if (this.tiles.size > 320) {
      const old = [...this.tiles.values()].filter((t) => t.used < this.frameNo - 2 && t.z > 2 && t.state !== 'loading').sort((a, b) => a.used - b.used);
      for (const t of old.slice(0, this.tiles.size - 260)) {
        t.tex?.dispose(); t.geo?.dispose();
        this.tiles.delete(t.key);
      }
    }
    return pending;
  }
}

export { MAX_LAT };
