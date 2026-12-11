import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  kelvinToHex,
  resolveDeviceStyle,
  type FloorMaterial,
  type HomeLayoutData,
  type LayoutDevicePlacement,
  type LayoutFurniture,
  type LayoutOpening,
  type LayoutRoom,
} from '../../../../shared/homeLayout';
import type { HomeEntityView, RoomEnvironmentSummary } from '../../types';
import type { SpatialSelection } from './Floorplan2DView';

interface Scene3DViewProps {
  layout: HomeLayoutData;
  entitiesById: Map<string, HomeEntityView>;
  roomEnvsByName: Map<string, RoomEnvironmentSummary>;
  editMode: boolean;
  showLights: boolean;
  showLabels: boolean;
  topDown: boolean;
  focusedRoomId: string | null;
  selection: SpatialSelection;
  onSelect: (sel: SpatialSelection) => void;
  onFocusRoom: (roomId: string | null) => void;
  onBrowseDevice: (entityId: string) => void;
  onWebGLUnavailable: () => void;
}

interface LabelProjection {
  key: string;
  kind: 'room' | 'device';
  text: string;
  x: number;
  y: number;
  on?: boolean;
  offline?: boolean;
}

interface DeviceRuntimeHandle {
  placement: LayoutDevicePlacement;
  indicatorMat: THREE.MeshStandardMaterial;
  poolMat?: THREE.MeshBasicMaterial;
  poolMesh?: THREE.Mesh;
  pointLight?: THREE.PointLight;
  worldPos: THREE.Vector3;
}

function createFloorTexture(material: FloorMaterial, colorHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = colorHex;
    ctx.fillRect(0, 0, 256, 256);
    if (material === 'wood') {
      ctx.strokeStyle = 'rgba(70,45,20,0.14)';
      ctx.lineWidth = 2;
      for (let y = 0; y < 256; y += 32) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(256, y);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      ctx.fillRect(0, 32, 256, 32);
      ctx.fillRect(0, 160, 256, 32);
    } else if (material === 'tile') {
      ctx.strokeStyle = 'rgba(40,48,46,0.14)';
      ctx.lineWidth = 2;
      for (let i = 0; i <= 256; i += 64) {
        ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 256); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(256, i); ctx.stroke();
      }
    } else if (material === 'terrazzo' || material === 'stone') {
      for (let i = 0; i < 60; i += 1) {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(60,60,55,0.08)' : 'rgba(255,255,255,0.12)';
        const sx = (i * 47) % 250;
        const sy = (i * 83) % 250;
        ctx.fillRect(sx, sy, 6, 4);
      }
    } else if (material === 'carpet') {
      ctx.fillStyle = 'rgba(0,0,0,0.04)';
      for (let y = 0; y < 256; y += 6) {
        ctx.fillRect(0, y, 256, 2);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createLightPoolTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 6, 128, 128, 126);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.42, 'rgba(255,255,255,0.45)');
    grad.addColorStop(0.78, 'rgba(255,255,255,0.10)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function lightColorOf(entity?: HomeEntityView): THREE.Color {
  if (!entity) return new THREE.Color('#ffdca8');
  const rgb = entity.attributes.rgb_color;
  if (Array.isArray(rgb) && rgb.length === 3) {
    return new THREE.Color(
      Math.min(255, Math.max(0, Number(rgb[0]))) / 255,
      Math.min(255, Math.max(0, Number(rgb[1]))) / 255,
      Math.min(255, Math.max(0, Number(rgb[2]))) / 255,
    );
  }
  const k = typeof entity.attributes.color_temp_kelvin === 'number' ? entity.attributes.color_temp_kelvin : 3600;
  return new THREE.Color(kelvinToHex(k));
}

function addWallWithOpenings(
  parent: THREE.Group,
  length: number,
  height: number,
  thickness: number,
  openings: LayoutOpening[],
  wallMat: THREE.Material,
  glassMat: THREE.Material,
  frameMat: THREE.Material,
  placeTransform: (mesh: THREE.Object3D, centerAlong: number, centerY: number) => void,
) {
  const sorted = [...openings].sort((a, b) => a.offset - b.offset);
  let cursor = 0;

  const addBox = (w: number, h: number, along: number, cy: number, mat: THREE.Material) => {
    if (w <= 0.02 || h <= 0.02) return;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, thickness), mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    placeTransform(mesh, along, cy);
    parent.add(mesh);
  };

  for (const op of sorted) {
    const start = Math.max(cursor, Math.min(length - 0.05, op.offset));
    const end = Math.min(length, start + op.width);
    if (start > cursor + 0.02) {
      addBox(start - cursor, height, (cursor + start) / 2, height / 2, wallMat);
    }
    const opW = Math.max(0.1, end - start);
    const opCenter = (start + end) / 2;
    if (op.kind === 'window') {
      const sill = 0.85;
      const topH = Math.max(0.1, height - sill - op.height);
      addBox(opW, sill, opCenter, sill / 2, wallMat);
      addBox(opW, topH, opCenter, height - topH / 2, wallMat);
      addBox(opW, op.height, opCenter, sill + op.height / 2, glassMat);
    } else {
      const topH = Math.max(0.1, height - op.height);
      addBox(opW, topH, opCenter, height - topH / 2, wallMat);
      if (op.kind === 'door' || op.kind === 'sliding_door') {
        // Slim doorframe header & posts
        addBox(opW, 0.06, opCenter, op.height - 0.03, frameMat);
        addBox(0.05, op.height, start + 0.025, op.height / 2, frameMat);
        addBox(0.05, op.height, end - 0.025, op.height / 2, frameMat);
      }
    }
    cursor = end;
  }

  if (cursor < length - 0.02) {
    addBox(length - cursor, height, (cursor + length) / 2, height / 2, wallMat);
  }
}

function buildFurnitureGroup(item: LayoutFurniture, selected: boolean): THREE.Group {
  const group = new THREE.Group();
  group.position.set(item.x, 0, item.z);
  group.rotation.y = (-item.rotation * Math.PI) / 180;
  group.userData = { pick: { kind: 'furniture', id: item.id } };

  const baseMat = new THREE.MeshStandardMaterial({
    color: item.color,
    roughness: 0.72,
    metalness: 0.05,
    emissive: selected ? new THREE.Color('#08757b') : new THREE.Color('#000000'),
    emissiveIntensity: selected ? 0.25 : 0,
  });

  const addPart = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material = baseMat) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { pick: { kind: 'furniture', id: item.id } };
    group.add(mesh);
  };

  if (item.kind === 'sofa') {
    addPart(item.width, item.height * 0.45, item.depth, 0, item.height * 0.225, 0);
    addPart(item.width, item.height * 0.55, item.depth * 0.24, 0, item.height * 0.72, -item.depth * 0.38);
    addPart(item.width * 0.12, item.height * 0.65, item.depth, -item.width * 0.44, item.height * 0.325, 0);
    addPart(item.width * 0.12, item.height * 0.65, item.depth, item.width * 0.44, item.height * 0.325, 0);
  } else if (item.kind === 'bed') {
    const pillowMat = new THREE.MeshStandardMaterial({ color: '#f8f6f1', roughness: 0.85 });
    addPart(item.width, item.height * 0.55, item.depth, 0, item.height * 0.275, 0);
    addPart(item.width, item.height * 1.45, 0.12, 0, item.height * 0.725, -item.depth / 2 + 0.06);
    addPart(item.width * 0.36, 0.14, 0.36, -item.width * 0.22, item.height * 0.62, -item.depth / 2 + 0.34, pillowMat);
    addPart(item.width * 0.36, 0.14, 0.36, item.width * 0.22, item.height * 0.62, -item.depth / 2 + 0.34, pillowMat);
  } else if (item.kind === 'plant') {
    const potMat = new THREE.MeshStandardMaterial({ color: '#b47d56', roughness: 0.8 });
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(item.width * 0.32, item.width * 0.24, item.height * 0.3, 12), potMat);
    pot.position.y = item.height * 0.15;
    pot.userData = { pick: { kind: 'furniture', id: item.id } };
    const crown = new THREE.Mesh(new THREE.SphereGeometry(item.width * 0.48, 12, 10), baseMat);
    crown.position.y = item.height * 0.65;
    crown.userData = { pick: { kind: 'furniture', id: item.id } };
    group.add(pot, crown);
  } else if (item.kind === 'dining_table' || item.kind === 'desk' || item.kind === 'coffee_table') {
    addPart(item.width, 0.06, item.depth, 0, item.height - 0.03, 0);
    const legH = item.height - 0.06;
    const lx = item.width / 2 - 0.08;
    const lz = item.depth / 2 - 0.08;
    addPart(0.06, legH, 0.06, -lx, legH / 2, -lz);
    addPart(0.06, legH, 0.06, lx, legH / 2, -lz);
    addPart(0.06, legH, 0.06, -lx, legH / 2, lz);
    addPart(0.06, legH, 0.06, lx, legH / 2, lz);
  } else {
    addPart(item.width, item.height, item.depth, 0, item.height / 2, 0);
  }

  return group;
}

function buildDeviceNode(
  dev: LayoutDevicePlacement,
  entity: HomeEntityView | undefined,
  selected: boolean,
  poolTexture: THREE.Texture,
  allowPointLight: boolean,
): { group: THREE.Group; handle: DeviceRuntimeHandle } {
  const style = resolveDeviceStyle(entity?.domain ?? 'switch', dev.style);
  const group = new THREE.Group();
  group.position.set(dev.x, dev.y, dev.z);
  group.rotation.y = (-dev.rotation * Math.PI) / 180;

  const bodyMat = new THREE.MeshStandardMaterial({
    color: dev.color || '#ffffff',
    roughness: 0.4,
    metalness: 0.15,
  });
  const indicatorMat = new THREE.MeshStandardMaterial({
    color: '#9ca3af',
    emissive: new THREE.Color('#000000'),
    emissiveIntensity: 0.2,
    roughness: 0.3,
  });

  let mainMesh: THREE.Mesh;
  if (style === 'ceiling_light' || style === 'spotlight') {
    mainMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(style === 'ceiling_light' ? 0.26 : 0.12, style === 'ceiling_light' ? 0.26 : 0.12, 0.06, 18),
      indicatorMat,
    );
  } else if (style === 'floor_lamp') {
    const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.04, 1.35, 10), bodyMat);
    stand.position.y = -0.68;
    group.add(stand);
    mainMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.28, 16), indicatorMat);
  } else if (style === 'ac_wall') {
    mainMesh = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.28, 0.22), bodyMat);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.04, 0.02), indicatorMat);
    bar.position.set(0, -0.09, 0.115);
    group.add(bar);
  } else if (style === 'tv') {
    mainMesh = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.78, 0.06), bodyMat);
    const screen = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.7, 0.02), indicatorMat);
    screen.position.z = 0.032;
    group.add(screen);
  } else if (style === 'curtain') {
    mainMesh = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.6, 0.08), indicatorMat);
  } else if (style === 'vacuum') {
    mainMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.09, 18), indicatorMat);
  } else if (style === 'purifier') {
    mainMesh = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.64, 0.32), bodyMat);
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.03, 16), indicatorMat);
    ring.position.y = 0.33;
    group.add(ring);
  } else {
    mainMesh = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 12), indicatorMat);
  }

  mainMesh.castShadow = true;
  mainMesh.userData = { pick: { kind: 'device', id: dev.id, entityId: dev.entityId } };
  group.add(mainMesh);

  if (selected) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.28, 0.36, 24),
      new THREE.MeshBasicMaterial({ color: '#f59e0b', side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -dev.y + 0.05;
    group.add(ring);
  }

  let poolMesh: THREE.Mesh | undefined;
  let poolMat: THREE.MeshBasicMaterial | undefined;
  let pointLight: THREE.PointLight | undefined;

  if (entity?.domain === 'light' || style === 'ceiling_light' || style === 'spotlight' || style === 'floor_lamp') {
    poolMat = new THREE.MeshBasicMaterial({
      map: poolTexture,
      color: '#ffd79a',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const size = dev.lightRadius * 1.45;
    poolMesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), poolMat);
    poolMesh.rotation.x = -Math.PI / 2;
    poolMesh.position.set(0, -dev.y + 0.03, 0);
    poolMesh.renderOrder = 2;
    group.add(poolMesh);

    if (allowPointLight) {
      pointLight = new THREE.PointLight('#ffd79a', 0, dev.lightRadius * 1.6, 1.5);
      pointLight.position.set(0, -0.25, 0);
      group.add(pointLight);
    }
  }

  return {
    group,
    handle: {
      placement: dev,
      indicatorMat,
      poolMat,
      poolMesh,
      pointLight,
      worldPos: new THREE.Vector3(dev.x, dev.y, dev.z),
    },
  };
}

function layoutCenterAndRadius(layout: HomeLayoutData, focusedRoomId: string | null) {
  const focusRoom: LayoutRoom | undefined = focusedRoomId
    ? layout.rooms.find((r) => r.id === focusedRoomId)
    : undefined;
  if (focusRoom) {
    return {
      cx: focusRoom.x + focusRoom.width / 2,
      cz: focusRoom.z + focusRoom.depth / 2,
      radius: Math.max(4.6, Math.max(focusRoom.width, focusRoom.depth) * 1.45),
    };
  }
  if (layout.rooms.length === 0) return { cx: 4, cz: 3.5, radius: 12 };
  const minX = Math.min(...layout.rooms.map((r) => r.x));
  const maxX = Math.max(...layout.rooms.map((r) => r.x + r.width));
  const minZ = Math.min(...layout.rooms.map((r) => r.z));
  const maxZ = Math.max(...layout.rooms.map((r) => r.z + r.depth));
  return {
    cx: (minX + maxX) / 2,
    cz: (minZ + maxZ) / 2,
    radius: Math.max(8, Math.hypot(maxX - minX, maxZ - minZ) * 1.05),
  };
}

export function Scene3DView({
  layout,
  entitiesById,
  roomEnvsByName,
  editMode,
  showLights,
  showLabels,
  topDown,
  focusedRoomId,
  selection,
  onSelect,
  onFocusRoom,
  onBrowseDevice,
  onWebGLUnavailable,
}: Scene3DViewProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [labels, setLabels] = useState<LabelProjection[]>([]);

  const stateRef = useRef({
    entitiesById,
    roomEnvsByName,
    editMode,
    showLights,
    showLabels,
    focusedRoomId,
    onSelect,
    onFocusRoom,
    onBrowseDevice,
  });
  stateRef.current = {
    entitiesById,
    roomEnvsByName,
    editMode,
    showLights,
    showLabels,
    focusedRoomId,
    onSelect,
    onFocusRoom,
    onBrowseDevice,
  };

  const handlesRef = useRef<DeviceRuntimeHandle[]>([]);
  const cameraGoalRef = useRef<{ target: THREE.Vector3; radius: number; theta: number; phi: number } | null>(null);
  const needsRenderRef = useRef(true);

  // Update camera target smoothly when room focus or topDown changes
  useEffect(() => {
    const { cx, cz, radius } = layoutCenterAndRadius(layout, focusedRoomId);
    cameraGoalRef.current = {
      target: new THREE.Vector3(cx, 0.4, cz),
      radius,
      theta: topDown ? 0.001 : 0.62,
      phi: topDown ? 0.14 : 0.92,
    };
    needsRenderRef.current = true;
  }, [layout, focusedRoomId, topDown]);

  // In-place HA state & lighting update (no scene rebuild!)
  useEffect(() => {
    for (const h of handlesRef.current) {
      const entity = entitiesById.get(h.placement.entityId);
      const isOn = Boolean(entity?.on && !entity.offline);
      const isOffline = Boolean(entity?.offline);
      const color = isOffline
        ? new THREE.Color('#a52140')
        : isOn
          ? entity?.domain === 'light'
            ? lightColorOf(entity)
            : new THREE.Color('#14b8a6')
          : new THREE.Color('#6b7280');

      h.indicatorMat.color.copy(color);
      h.indicatorMat.emissive.copy(isOn || isOffline ? color : new THREE.Color('#000000'));
      h.indicatorMat.emissiveIntensity = isOffline ? 0.55 : isOn ? 0.85 : 0.05;

      const brightness = typeof entity?.attributes.brightness === 'number'
        ? Math.max(0.15, entity.attributes.brightness / 255)
        : 0.85;
      const lit = showLights && isOn && !isOffline && (entity?.domain === 'light');
      if (h.poolMat && h.poolMesh) {
        h.poolMesh.visible = lit;
        if (lit) {
          h.poolMat.color.copy(color);
          h.poolMat.opacity = Math.min(0.75, 0.25 + brightness * 0.42 * h.placement.lightIntensity);
        }
      }
      if (h.pointLight) {
        h.pointLight.color.copy(color);
        h.pointLight.intensity = lit ? brightness * 2.2 * h.placement.lightIntensity : 0;
      }
    }
    needsRenderRef.current = true;
  }, [entitiesById, showLights]);

  // Build Three.js scene when layout or selection changes
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      onWebGLUnavailable();
      return;
    }

    const width = Math.max(300, host.clientWidth);
    const height = Math.max(300, host.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.innerHTML = '';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const isDark = document.documentElement.getAttribute('data-theme') === 'chinese-zen'
      || document.documentElement.getAttribute('data-theme') === 'slate-teal';
    scene.background = new THREE.Color(isDark ? '#111614' : '#f1efe7');

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 120);
    const init = layoutCenterAndRadius(layout, stateRef.current.focusedRoomId);
    const camState = {
      target: new THREE.Vector3(init.cx, 0.4, init.cz),
      radius: init.radius,
      theta: topDown ? 0.001 : 0.62,
      phi: topDown ? 0.14 : 0.92,
    };

    // Ambient + soft architectural directional light
    const ambient = new THREE.AmbientLight('#ffffff', isDark ? 0.45 : 0.72);
    const hemi = new THREE.HemisphereLight('#fffbf2', '#7a8a82', isDark ? 0.35 : 0.5);
    const sun = new THREE.DirectionalLight('#fff8eb', isDark ? 0.55 : 0.85);
    sun.position.set(init.cx + 9, 15, init.cz + 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    scene.add(ambient, hemi, sun);

    // Subtle ground grid
    const grid = new THREE.GridHelper(32, 32, isDark ? '#2a3430' : '#d5d1c7', isDark ? '#1c2420' : '#e6e2d8');
    grid.position.set(init.cx, -0.01, init.cz);
    scene.add(grid);

    const textures: THREE.Texture[] = [];
    const poolTexture = createLightPoolTexture();
    textures.push(poolTexture);

    // Optional floorplan image plane
    if (layout.floorplan?.visible && layout.floorplan.imageId) {
      const loader = new THREE.TextureLoader();
      const fpTex = loader.load(`/api/home/layouts/floorplan/${encodeURIComponent(layout.floorplan.imageId)}`, () => {
        needsRenderRef.current = true;
      });
      textures.push(fpTex);
      const fpPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(layout.floorplan.widthMeters, layout.floorplan.depthMeters),
        new THREE.MeshBasicMaterial({ map: fpTex, transparent: true, opacity: layout.floorplan.opacity }),
      );
      fpPlane.rotation.x = -Math.PI / 2;
      fpPlane.position.set(
        layout.floorplan.offsetX + layout.floorplan.widthMeters / 2,
        0.005,
        layout.floorplan.offsetZ + layout.floorplan.depthMeters / 2,
      );
      scene.add(fpPlane);
    }

    const pickables: THREE.Object3D[] = [];
    const glassMat = new THREE.MeshStandardMaterial({ color: '#8fd3f4', transparent: true, opacity: 0.38, roughness: 0.1 });
    const frameMat = new THREE.MeshStandardMaterial({ color: '#7c5c3e', roughness: 0.7 });
    const wallThickness = 0.12;

    // Rooms
    for (const room of layout.rooms) {
      const roomGroup = new THREE.Group();
      const floorTex = createFloorTexture(room.floorMaterial, room.floorColor);
      textures.push(floorTex);
      const isSel = selection?.kind === 'room' && selection.id === room.id;
      const floorMat = new THREE.MeshStandardMaterial({
        map: floorTex,
        roughness: room.floorMaterial === 'tile' ? 0.35 : 0.78,
        emissive: isSel ? new THREE.Color('#08757b') : new THREE.Color('#000000'),
        emissiveIntensity: isSel ? 0.15 : 0,
      });
      const floor = new THREE.Mesh(new THREE.BoxGeometry(room.width, 0.04, room.depth), floorMat);
      floor.position.set(room.x + room.width / 2, 0.02, room.z + room.depth / 2);
      floor.receiveShadow = true;
      floor.userData = { pick: { kind: 'room', id: room.id } };
      roomGroup.add(floor);
      pickables.push(floor);

      const wallMat = new THREE.MeshStandardMaterial({ color: room.wallColor, roughness: 0.85 });
      // North wall (z = room.z)
      addWallWithOpenings(
        roomGroup,
        room.width,
        room.wallHeight,
        wallThickness,
        room.openings.filter((o) => o.wall === 'north'),
        wallMat,
        glassMat,
        frameMat,
        (m, along, cy) => m.position.set(room.x + along, cy, room.z),
      );
      // South wall (z = room.z + room.depth) - slightly lower cutaway height for clear interior view
      addWallWithOpenings(
        roomGroup,
        room.width,
        room.wallHeight * 0.42,
        wallThickness,
        room.openings.filter((o) => o.wall === 'south'),
        wallMat,
        glassMat,
        frameMat,
        (m, along, cy) => m.position.set(room.x + along, cy, room.z + room.depth),
      );
      // West wall (x = room.x)
      addWallWithOpenings(
        roomGroup,
        room.depth,
        room.wallHeight,
        wallThickness,
        room.openings.filter((o) => o.wall === 'west'),
        wallMat,
        glassMat,
        frameMat,
        (m, along, cy) => {
          m.rotation.y = Math.PI / 2;
          m.position.set(room.x, cy, room.z + along);
        },
      );
      // East wall (x = room.x + room.width) - cutaway for interior visibility
      addWallWithOpenings(
        roomGroup,
        room.depth,
        room.wallHeight * 0.42,
        wallThickness,
        room.openings.filter((o) => o.wall === 'east'),
        wallMat,
        glassMat,
        frameMat,
        (m, along, cy) => {
          m.rotation.y = Math.PI / 2;
          m.position.set(room.x + room.width, cy, room.z + along);
        },
      );
      scene.add(roomGroup);
    }

    // Furniture
    for (const item of layout.furniture) {
      const fGroup = buildFurnitureGroup(item, selection?.kind === 'furniture' && selection.id === item.id);
      scene.add(fGroup);
      pickables.push(fGroup);
    }

    // Devices & lighting handles (budget up to 6 GPU PointLights, all lights keep floor radial pools!)
    const nextHandles: DeviceRuntimeHandle[] = [];
    let gpuLightsUsed = 0;
    for (const dev of layout.devices) {
      const entity = stateRef.current.entitiesById.get(dev.entityId);
      const isLight = entity?.domain === 'light';
      const allowPoint = isLight && gpuLightsUsed < 6;
      if (allowPoint) gpuLightsUsed += 1;
      const { group, handle } = buildDeviceNode(
        dev,
        entity,
        selection?.kind === 'device' && selection.id === dev.id,
        poolTexture,
        allowPoint,
      );
      scene.add(group);
      pickables.push(group);
      nextHandles.push(handle);
    }
    handlesRef.current = nextHandles;

    // Apply initial live states immediately
    for (const h of nextHandles) {
      const entity = stateRef.current.entitiesById.get(h.placement.entityId);
      const isOn = Boolean(entity?.on && !entity.offline);
      const isOffline = Boolean(entity?.offline);
      const color = isOffline
        ? new THREE.Color('#a52140')
        : isOn
          ? entity?.domain === 'light'
            ? lightColorOf(entity)
            : new THREE.Color('#14b8a6')
          : new THREE.Color('#6b7280');
      h.indicatorMat.color.copy(color);
      h.indicatorMat.emissive.copy(isOn || isOffline ? color : new THREE.Color('#000000'));
      h.indicatorMat.emissiveIntensity = isOffline ? 0.55 : isOn ? 0.85 : 0.05;
      const brightness = typeof entity?.attributes.brightness === 'number' ? Math.max(0.15, entity.attributes.brightness / 255) : 0.85;
      const lit = stateRef.current.showLights && isOn && !isOffline && entity?.domain === 'light';
      if (h.poolMat && h.poolMesh) {
        h.poolMesh.visible = lit;
        if (lit) {
          h.poolMat.color.copy(color);
          h.poolMat.opacity = Math.min(0.75, 0.25 + brightness * 0.42 * h.placement.lightIntensity);
        }
      }
      if (h.pointLight) {
        h.pointLight.color.copy(color);
        h.pointLight.intensity = lit ? brightness * 2.2 * h.placement.lightIntensity : 0;
      }
    }

    // Pointer orbit / pan / zoom + click raycasting
    const raycaster = new THREE.Raycaster();
    let pointerDown: { x: number; y: number; button: number; moved: boolean } | null = null;
    const dom = renderer.domElement;

    const onPointerDown = (e: PointerEvent) => {
      cameraGoalRef.current = null;
      pointerDown = { x: e.clientX, y: e.clientY, button: e.button, moved: false };
      dom.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!pointerDown) return;
      const dx = e.clientX - pointerDown.x;
      const dy = e.clientY - pointerDown.y;
      if (Math.hypot(dx, dy) > 4) pointerDown.moved = true;
      pointerDown.x = e.clientX;
      pointerDown.y = e.clientY;
      if (e.shiftKey || pointerDown.button === 2) {
        const panScale = camState.radius * 0.0018;
        const right = new THREE.Vector3(Math.cos(camState.theta), 0, -Math.sin(camState.theta));
        const forward = new THREE.Vector3(-Math.sin(camState.theta), 0, -Math.cos(camState.theta));
        camState.target.addScaledVector(right, -dx * panScale);
        camState.target.addScaledVector(forward, dy * panScale);
      } else {
        camState.theta -= dx * 0.007;
        camState.phi = Math.min(1.42, Math.max(0.12, camState.phi - dy * 0.006));
      }
      needsRenderRef.current = true;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!pointerDown) return;
      const wasClick = !pointerDown.moved;
      pointerDown = null;
      if (!wasClick) return;

      const rect = dom.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObjects(pickables, true);
      if (hits.length === 0) {
        stateRef.current.onSelect(null);
        return;
      }
      // Prefer device hit over furniture/room
      let picked: { kind: string; id: string; entityId?: string } | null = null;
      for (const hit of hits) {
        let obj: THREE.Object3D | null = hit.object;
        while (obj && !obj.userData?.pick) obj = obj.parent;
        const p = obj?.userData?.pick as { kind: string; id: string; entityId?: string } | undefined;
        if (!p) continue;
        if (p.kind === 'device') { picked = p; break; }
        if (!picked) picked = p;
      }
      if (!picked) return;
      if (picked.kind === 'device') {
        stateRef.current.onSelect({ kind: 'device', id: picked.id });
        if (!stateRef.current.editMode && picked.entityId) {
          stateRef.current.onBrowseDevice(picked.entityId);
        }
      } else if (picked.kind === 'furniture' && stateRef.current.editMode) {
        stateRef.current.onSelect({ kind: 'furniture', id: picked.id });
      } else if (picked.kind === 'room') {
        if (stateRef.current.editMode) {
          stateRef.current.onSelect({ kind: 'room', id: picked.id });
        } else {
          stateRef.current.onFocusRoom(stateRef.current.focusedRoomId === picked.id ? null : picked.id);
        }
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      cameraGoalRef.current = null;
      camState.radius = Math.min(34, Math.max(3.2, camState.radius + e.deltaY * 0.01));
      needsRenderRef.current = true;
    };
    const onContext = (e: MouseEvent) => e.preventDefault();

    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('wheel', onWheel, { passive: false });
    dom.addEventListener('contextmenu', onContext);

    const onResize = () => {
      const w = Math.max(300, host.clientWidth);
      const h = Math.max(300, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      needsRenderRef.current = true;
    };
    window.addEventListener('resize', onResize);

    let rafId = 0;
    let lastLabelSync = 0;

    const projectLabels = () => {
      if (!stateRef.current.showLabels) {
        setLabels((prev) => (prev.length ? [] : prev));
        return;
      }
      const w = host.clientWidth;
      const h = host.clientHeight;
      const next: LabelProjection[] = [];
      const v = new THREE.Vector3();
      for (const room of layout.rooms) {
        v.set(room.x + room.width / 2, 0.25, room.z + room.depth / 2).project(camera);
        if (v.z > 1) continue;
        const env = stateRef.current.roomEnvsByName.get(room.name);
        const text = env?.temperature !== undefined ? `${room.name} · ${env.temperature}°C` : room.name;
        next.push({ key: `r-${room.id}`, kind: 'room', text, x: ((v.x + 1) / 2) * w, y: ((-v.y + 1) / 2) * h });
      }
      for (const hnd of nextHandles) {
        const entity = stateRef.current.entitiesById.get(hnd.placement.entityId);
        v.copy(hnd.worldPos).project(camera);
        if (v.z > 1) continue;
        next.push({
          key: `d-${hnd.placement.id}`,
          kind: 'device',
          text: entity?.name ?? hnd.placement.label,
          x: ((v.x + 1) / 2) * w,
          y: ((-v.y + 1) / 2) * h,
          on: Boolean(entity?.on && !entity.offline),
          offline: Boolean(entity?.offline),
        });
      }
      setLabels(next);
    };

    const tick = (ts: number) => {
      rafId = window.requestAnimationFrame(tick);
      if (document.hidden) return;
      const goal = cameraGoalRef.current;
      if (goal) {
        camState.target.lerp(goal.target, 0.14);
        camState.radius += (goal.radius - camState.radius) * 0.14;
        camState.theta += (goal.theta - camState.theta) * 0.14;
        camState.phi += (goal.phi - camState.phi) * 0.14;
        needsRenderRef.current = true;
        if (
          camState.target.distanceTo(goal.target) < 0.02
          && Math.abs(camState.radius - goal.radius) < 0.02
          && Math.abs(camState.phi - goal.phi) < 0.005
        ) {
          cameraGoalRef.current = null;
        }
      }
      if (!needsRenderRef.current) return;
      needsRenderRef.current = false;

      const sinPhi = Math.sin(camState.phi);
      camera.position.set(
        camState.target.x + camState.radius * sinPhi * Math.sin(camState.theta),
        camState.target.y + camState.radius * Math.cos(camState.phi),
        camState.target.z + camState.radius * sinPhi * Math.cos(camState.theta),
      );
      camera.lookAt(camState.target);
      renderer.render(scene, camera);

      if (ts - lastLabelSync > 90) {
        lastLabelSync = ts;
        projectLabels();
      }
    };

    needsRenderRef.current = true;
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('contextmenu', onContext);
      for (const tex of textures) tex.dispose();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
      renderer.dispose();
      handlesRef.current = [];
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, selection]);

  return (
    <>
      <div ref={hostRef} className="spatial-3d-host" />
      {showLabels && labels.length > 0 ? (
        <div className="spatial-overlay-labels" aria-hidden="true">
          {labels.map((item) => (
            <span
              key={item.key}
              className={item.kind === 'room'
                ? 'spatial-room-tag'
                : `spatial-dev-tag${item.offline ? ' offline' : item.on ? ' on' : ''}`}
              style={{ left: item.x, top: item.y }}
            >
              {item.text}
            </span>
          ))}
        </div>
      ) : null}
    </>
  );
}
