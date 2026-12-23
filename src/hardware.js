import {
  BoxGeometry,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  TubeGeometry,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {
  createBrushedMetalTextures,
  createEpoxyChipTexture,
  createFcBgaSubstrateTextures,
  createInductorTopTextures,
  createMainboardPcbTextures,
  createSiliconDieTextures,
  exportMountingHoles,
} from './textures.js';

function createRoundedRectShape(w, d, r) {
  const s = new Shape();
  const hw = w / 2;
  const hd = d / 2;
  const rad = Math.min(r, hw, hd);
  s.moveTo(-hw + rad, -hd);
  s.lineTo(hw - rad, -hd);
  s.quadraticCurveTo(hw, -hd, hw, -hd + rad);
  s.lineTo(hw, hd - rad);
  s.quadraticCurveTo(hw, hd, hw - rad, hd);
  s.lineTo(-hw + rad, hd);
  s.quadraticCurveTo(-hw, hd, -hw, hd - rad);
  s.lineTo(-hw, -hd + rad);
  s.quadraticCurveTo(-hw, -hd, -hw + rad, -hd);
  return s;
}

function createFrameRectShape(outerW, outerD, innerW, innerD, outerR, innerR) {
  const outer = createRoundedRectShape(outerW, outerD, outerR);
  const hole = createRoundedRectShape(innerW, innerD, innerR);
  outer.holes.push(hole);
  return outer;
}

/**
 * Builds a mathematical helical compression spring Curve3 for realistic heatsink retention screws
 */
function createHelixCurve(radius, height, turns, pointsCount = 140) {
  const pts = [];
  for (let i = 0; i <= pointsCount; i++) {
    const t = i / pointsCount;
    const angle = t * turns * Math.PI * 2;
    pts.push(new Vector3(Math.cos(angle) * radius, t * height, Math.sin(angle) * radius));
  }
  return new CatmullRomCurve3(pts);
}

/**
 * Builds the complete, engineering-accurate handheld gaming mainboard, FC-BGA bare-die SoC,
 * LPDDR5X memory, 4-phase VRM rail, EMI shield fence, I/O ports, and skived copper heatsink.
 * Scales hardware geometry detail cleanly from ~200K tris (Lite) up to 4M–9M+ real hardware tris (Heavy/Extreme).
 */
export function buildMainboardAssembly({ tierConfig, geometryBoost = false, maxAnisotropy = 16 }) {
  const root = new Group();
  const disposables = [];
  const trackGeo = (g) => {
    disposables.push(g);
    return g;
  };
  const trackMat = (m) => {
    disposables.push(m);
    return m;
  };

  const dummy = new Object3D();
  const boardW = 10.8;
  const boardD = 8.0;
  const boardThickness = 0.16;
  const plexiY = -0.22;
  const pcbBottomY = 0.12;
  const pcbTopY = pcbBottomY + boardThickness; // 0.28

  // Detail multipliers driven by Stress Tier & Geometry Stress workload
  const segMult = geometryBoost ? Math.min(2.2, tierConfig.geoSubdiv * 1.32) : tierConfig.geoSubdiv;
  const bevelSegs = Math.max(2, Math.round(3 * segMult));
  const bgaSegW = Math.max(10, Math.round(28 * segMult));
  const bgaSegH = Math.max(8, Math.round(20 * segMult));
  const finCount = Math.round(tierConfig.finCount * (geometryBoost ? 1.35 : 1.0));

  // Shared Physical PBR Materials
  const brushedMaps = createBrushedMetalTextures(maxAnisotropy);
  disposables.push(brushedMaps.normalMap, brushedMaps.roughnessMap);

  const brushedNickelMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(0xcfd5de),
      metalness: 0.96,
      roughness: 0.21,
      normalMap: brushedMaps.normalMap,
      roughnessMap: brushedMaps.roughnessMap,
      clearcoat: 0.15,
      clearcoatRoughness: 0.25,
      envMapIntensity: 1.35,
    })
  );

  const stainlessMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(0xd9dfe8),
      metalness: 0.97,
      roughness: 0.17,
      normalMap: brushedMaps.normalMap,
      envMapIntensity: 1.4,
    })
  );

  const darkAnodizedMat = trackMat(
    new MeshStandardMaterial({
      color: new Color(0x22262e),
      metalness: 0.88,
      roughness: 0.3,
      envMapIntensity: 1.15,
    })
  );

  const rawCopperMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(0xd98762),
      metalness: 0.98,
      roughness: 0.22,
      normalMap: brushedMaps.normalMap,
      roughnessMap: brushedMaps.roughnessMap,
      clearcoat: 0.12,
      clearcoatRoughness: 0.28,
      envMapIntensity: 1.45,
    })
  );

  const sinteredCopperPipeMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(0xd47f59),
      metalness: 0.97,
      roughness: 0.26,
      normalMap: brushedMaps.normalMap,
      envMapIntensity: 1.4,
    })
  );

  const solderTinSilverMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(0xd4dae2),
      metalness: 0.95,
      roughness: 0.22,
      envMapIntensity: 1.3,
    })
  );

  const enigGoldMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(0xe6be70),
      metalness: 0.98,
      roughness: 0.16,
      envMapIntensity: 1.45,
    })
  );

  const mlccCeramicTanMat = trackMat(
    new MeshStandardMaterial({
      color: new Color(0x8e6b4e),
      metalness: 0.06,
      roughness: 0.42,
      envMapIntensity: 0.95,
    })
  );

  const mlccDarkCeramicMat = trackMat(
    new MeshStandardMaterial({
      color: new Color(0x5b4738),
      metalness: 0.08,
      roughness: 0.44,
      envMapIntensity: 0.9,
    })
  );

  const chipResistorBlackMat = trackMat(
    new MeshStandardMaterial({
      color: new Color(0x181a1e),
      metalness: 0.12,
      roughness: 0.36,
      envMapIntensity: 0.9,
    })
  );

  const tantalumPolymerMat = trackMat(
    new MeshStandardMaterial({
      color: new Color(0x1c1e23),
      metalness: 0.1,
      roughness: 0.48,
      envMapIntensity: 0.85,
    })
  );

  const fr4CoreEdgeMat = trackMat(
    new MeshStandardMaterial({
      color: new Color(0x4b432b), // realistic dark olive-amber multi-layer FR-4 fiberglass core edge
      metalness: 0.12,
      roughness: 0.62,
    })
  );

  // Start PCB texture painter so every SMD component registers real gold ENIG pads underneath!
  const pcbPainter = createMainboardPcbTextures(maxAnisotropy, boardW, boardD);

  // Collect all SMD passive components for batched high-poly InstancedMesh rendering
  const mlccList = []; // { x, y, z, len, wid, hgt, rotY, dark }
  const resistorList = []; // { x, y, z, len, wid, hgt, rotY }
  const tantalumList = []; // { x, y, z, len, wid, hgt, rotY }
  const bgaBalls = []; // { x, y, z, r }

  const addMlcc = (x, z, sizeType = '0402', horiz = true, yBase = pcbTopY, paintPad = true) => {
    const dims =
      sizeType === '01005'
        ? [0.095, 0.048, 0.045]
        : sizeType === '0201'
          ? [0.135, 0.068, 0.062]
          : sizeType === '0603'
            ? [0.26, 0.135, 0.125]
            : [0.185, 0.095, 0.088]; // 0402
    const [len, wid, hgt] = dims;
    if (paintPad) {
      pcbPainter.paintSmdFootprint(x, z, horiz ? len : wid, horiz ? wid : len, horiz);
    }
    mlccList.push({
      x,
      y: yBase,
      z,
      len,
      wid,
      hgt,
      rotY: horiz ? 0 : Math.PI / 2,
      dark: sizeType === '0603',
    });
  };

  const addResistor = (x, z, horiz = true) => {
    const [len, wid, hgt] = [0.17, 0.09, 0.055];
    pcbPainter.paintSmdFootprint(x, z, horiz ? len : wid, horiz ? wid : len, horiz);
    resistorList.push({ x, y: pcbTopY, z, len, wid, hgt, rotY: horiz ? 0 : Math.PI / 2 });
  };

  const addTantalum = (x, z, horiz = true) => {
    const [len, wid, hgt] = [0.44, 0.28, 0.19];
    pcbPainter.paintSmdFootprint(x, z, horiz ? len : wid, horiz ? wid : len, horiz);
    tantalumList.push({ x, y: pcbTopY, z, len, wid, hgt, rotY: horiz ? 0 : Math.PI / 2 });
  };

  // ============================================================================
  // 1. CNC MACHINED STANDOFFS & 10-LAYER HDI MAINBOARD PCB
  // ============================================================================
  const holes = exportMountingHoles();
  const standoffH = pcbBottomY - plexiY;
  const standoffGeo = trackGeo(new CylinderGeometry(0.24, 0.27, standoffH, Math.round(28 * Math.min(1.6, segMult))));
  holes
    .filter((h) => h.hasStandoff)
    .forEach((h) => {
      const post = new Mesh(standoffGeo, darkAnodizedMat);
      post.position.set(h.x, plexiY + standoffH / 2, h.z);
      post.castShadow = true;
      post.receiveShadow = true;
      root.add(post);
    });

  // FR-4 multi-layer fiberglass board core (slightly inset from top/bottom black solder-mask skins so olive core edge shows!)
  const pcbCoreShape = createRoundedRectShape(boardW, boardD, 0.22);
  const pcbCoreGeo = trackGeo(
    new ExtrudeGeometry(pcbCoreShape, {
      depth: boardThickness - 0.016,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 2,
    })
  );
  pcbCoreGeo.rotateX(-Math.PI / 2);
  const pcbCoreMesh = new Mesh(pcbCoreGeo, fr4CoreEdgeMat);
  pcbCoreMesh.position.y = pcbBottomY + 0.008;
  pcbCoreMesh.castShadow = true;
  pcbCoreMesh.receiveShadow = true;
  root.add(pcbCoreMesh);

  // Internal copper ground plane edge glint line along rounded PCB perimeter (zero sharp corner overhang!)
  const copperEdgeShape = createRoundedRectShape(boardW + 0.004, boardD + 0.004, 0.22);
  const copperPlaneEdgeGeo = trackGeo(
    new ExtrudeGeometry(copperEdgeShape, {
      depth: 0.014,
      bevelEnabled: false,
    })
  );
  copperPlaneEdgeGeo.rotateX(-Math.PI / 2);
  const copperPlaneEdge = new Mesh(copperPlaneEdgeGeo, enigGoldMat);
  copperPlaneEdge.position.y = pcbBottomY + boardThickness * 0.5 - 0.007;
  root.add(copperPlaneEdge);

  // ============================================================================
  // 2. FLIP-CHIP BARE-DIE FLAGSHIP MOBILE SoC PACKAGE (U1 — CENTER)
  // ============================================================================
  const socX = -0.15;
  const socZ = 0.45;
  const socSize = 2.92;
  const bgaGap = 0.042;
  const subThick = 0.088;
  const subBottomY = pcbTopY + bgaGap;
  const subTopY = subBottomY + subThick;

  // 2a. Authentic 3D Eutectic BGA Solder Ball Grid under U1 (37x37 full array on Heavy/Extreme)
  const socGridN = tierConfig.bgaGridSoc; // e.g. 18 on Lite, 30 on Std, 38 on Heavy, 48 on Extreme
  const socBallPitch = (socSize - 0.26) / Math.max(1, socGridN - 1);
  for (let ix = 0; ix < socGridN; ix++) {
    for (let iz = 0; iz < socGridN; iz++) {
      // Skip dead-center thermal/depopulated island pattern like real Qualcomm FC-BGA packages
      const nx = ix / (socGridN - 1) - 0.5;
      const nz = iz / (socGridN - 1) - 0.5;
      if (Math.abs(nx) > 0.14 && Math.abs(nx) < 0.22 && Math.abs(nz) > 0.14 && Math.abs(nz) < 0.22) continue;
      bgaBalls.push({
        x: socX - (socSize - 0.26) / 2 + ix * socBallPitch,
        y: pcbTopY + bgaGap * 0.52,
        z: socZ - (socSize - 0.26) / 2 + iz * socBallPitch,
        r: bgaGap * 0.58,
      });
    }
  }

  // 2b. Dark Spruce-Teal Organic ABF FC-BGA Interposer Substrate
  const subMaps = createFcBgaSubstrateTextures(maxAnisotropy);
  disposables.push(subMaps.map, subMaps.normalMap, subMaps.roughnessMap, subMaps.metalnessMap);
  const subMat = trackMat(
    new MeshPhysicalMaterial({
      map: subMaps.map,
      normalMap: subMaps.normalMap,
      roughnessMap: subMaps.roughnessMap,
      metalnessMap: subMaps.metalnessMap,
      roughness: 0.42,
      metalness: 0.85,
      clearcoat: 0.28,
      clearcoatRoughness: 0.24,
      envMapIntensity: 1.15,
    })
  );
  const subGeo = trackGeo(new RoundedBoxGeometry(socSize, subThick, socSize, bevelSegs, 0.022));
  const subMesh = new Mesh(subGeo, subMat);
  subMesh.position.set(socX, subBottomY + subThick / 2, socZ);
  subMesh.castShadow = true;
  subMesh.receiveShadow = true;
  root.add(subMesh);

  // 2c. Machined Brushed Nickel-Plated Copper Package Stiffener Ring (signature perimeter collar!)
  const stiffShape = createFrameRectShape(socSize - 0.04, socSize - 0.04, 2.24, 2.24, 0.08, 0.07);
  const stiffGeo = trackGeo(
    new ExtrudeGeometry(stiffShape, {
      depth: 0.075,
      bevelEnabled: true,
      bevelThickness: 0.022,
      bevelSize: 0.022,
      bevelSegments: bevelSegs + 1,
    })
  );
  stiffGeo.rotateX(-Math.PI / 2);
  const stiffMesh = new Mesh(stiffGeo, brushedNickelMat);
  stiffMesh.position.set(socX, subTopY, socZ);
  stiffMesh.castShadow = true;
  stiffMesh.receiveShadow = true;
  root.add(stiffMesh);

  // 2d. Perimeter Die-Side 01005 Ceramic MLCC Decoupling Capacitors on FC-BGA Substrate
  const dieW = 1.56;
  const dieD = 1.42;
  const capOffsetW = dieW / 2 + 0.235;
  const capOffsetD = dieD / 2 + 0.235;
  for (let i = -7; i <= 7; i++) {
    addMlcc(socX + i * 0.102, socZ - capOffsetD, '01005', false, subTopY, false);
    addMlcc(socX + i * 0.102, socZ + capOffsetD, '01005', false, subTopY, false);
  }
  for (let i = -6; i <= 6; i++) {
    addMlcc(socX - capOffsetW, socZ + i * 0.102, '01005', true, subTopY, false);
    addMlcc(socX + capOffsetW, socZ + i * 0.102, '01005', true, subTopY, false);
  }

  // 2e. Glossy Jet-Black Capillary Epoxy Underfill Meniscus Fillet around Die Base
  const underfillMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(0x07080a),
      metalness: 0.04,
      roughness: 0.07,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.4,
    })
  );
  const underfillShape = createRoundedRectShape(dieW + 0.15, dieD + 0.15, 0.06);
  const underfillGeo = trackGeo(
    new ExtrudeGeometry(underfillShape, {
      depth: 0.024,
      bevelEnabled: true,
      bevelThickness: 0.026,
      bevelSize: 0.048,
      bevelSegments: bevelSegs + 2,
    })
  );
  underfillGeo.rotateX(-Math.PI / 2);
  const underfillMesh = new Mesh(underfillGeo, underfillMat);
  underfillMesh.position.set(socX, subTopY, socZ);
  underfillMesh.receiveShadow = true;
  root.add(underfillMesh);

  // 2f. Exposed Mirror-Polished Monocrystalline Bare Silicon Die (<100> Si, n ≈ 3.88 + Physical Thin-Film Diffraction!)
  const dieMaps = createSiliconDieTextures(maxAnisotropy);
  disposables.push(dieMaps.map, dieMaps.iridescenceThicknessMap, dieMaps.roughnessMap, dieMaps.normalMap);

  const dieH = 0.088;
  const siliconDieMat = trackMat(
    new MeshPhysicalMaterial({
      map: dieMaps.map,
      normalMap: dieMaps.normalMap,
      roughnessMap: dieMaps.roughnessMap,
      color: new Color(0x7c8592),
      metalness: 0.91,
      roughness: 0.042,
      clearcoat: 1.0,
      clearcoatRoughness: 0.025,
      iridescence: 0.36,
      iridescenceIOR: 1.62,
      iridescenceThicknessMinimum: 210,
      iridescenceThicknessMaximum: 460,
      iridescenceThicknessMap: dieMaps.iridescenceThicknessMap,
      reflectivity: 1.0,
      envMapIntensity: 1.85,
    })
  );
  const dieGeo = trackGeo(new RoundedBoxGeometry(dieW, dieH, dieD, bevelSegs + 1, 0.012));
  const dieMesh = new Mesh(dieGeo, siliconDieMat);
  dieMesh.position.set(socX, subTopY + dieH / 2 + 0.008, socZ);
  dieMesh.castShadow = true;
  dieMesh.receiveShadow = true;
  root.add(dieMesh);

  // ============================================================================
  // 3. DUAL ADJACENT LPDDR5X DRAM BGA PACKAGES (U201 & U202)
  // ============================================================================
  const dramMaps = createEpoxyChipTexture(['SEC 648 · KR', 'K3KLALA0CM', 'LPDDR5X-8533'], maxAnisotropy);
  disposables.push(dramMaps.map, dramMaps.normalMap);
  const epoxyIcMat = trackMat(
    new MeshPhysicalMaterial({
      map: dramMaps.map,
      normalMap: dramMaps.normalMap,
      color: new Color(0xffffff),
      metalness: 0.08,
      roughness: 0.44,
      clearcoat: 0.08,
      clearcoatRoughness: 0.45,
      envMapIntensity: 1.0,
    })
  );

  const dramSpecs = [
    { x: 2.52, z: -0.25, w: 1.16, d: 1.36, h: 0.105 },
    { x: 2.52, z: 1.35, w: 1.16, d: 1.36, h: 0.105 },
  ];
  dramSpecs.forEach((dr) => {
    const mesh = new Mesh(trackGeo(new RoundedBoxGeometry(dr.w, dr.h, dr.d, bevelSegs, 0.018)), epoxyIcMat);
    mesh.position.set(dr.x, pcbTopY + 0.032 + dr.h / 2, dr.z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);

    // Real 3D BGA solder ball matrix underneath each LPDDR5X chip
    const gn = Math.max(8, Math.round(tierConfig.bgaGridDram));
    for (let ix = 0; ix < gn; ix++) {
      for (let iz = 0; iz < gn; iz++) {
        // Authentic LPDDR5X 2-channel perimeter ball pattern with central routing channel
        const nx = Math.abs(ix / (gn - 1) - 0.5);
        if (nx < 0.14) continue;
        bgaBalls.push({
          x: dr.x - (dr.w - 0.16) / 2 + (ix / (gn - 1)) * (dr.w - 0.16),
          y: pcbTopY + 0.018,
          z: dr.z - (dr.d - 0.16) / 2 + (iz / (gn - 1)) * (dr.d - 0.16),
          r: 0.02,
        });
      }
    }

    // Local high-frequency 0201 decoupling MLCCs along LPDDR5X edges
    for (let c = -3; c <= 3; c++) {
      addMlcc(dr.x + 0.72, dr.z + c * 0.17, '0201', true);
    }
  });

  // 38.4MHz Gold-Lid Ceramic Reference Clock Crystal (XTAL1) inside shield compartment
  const xtalBase = new Mesh(trackGeo(new RoundedBoxGeometry(0.34, 0.055, 0.26, 2, 0.015)), mlccDarkCeramicMat);
  xtalBase.position.set(2.90, pcbTopY + 0.028, 2.34);
  root.add(xtalBase);
  const xtalLid = new Mesh(trackGeo(new RoundedBoxGeometry(0.31, 0.022, 0.23, 2, 0.01)), enigGoldMat);
  xtalLid.position.set(2.90, pcbTopY + 0.066, 2.34);
  xtalLid.castShadow = true;
  root.add(xtalLid);

  // ============================================================================
  // 4. STAMPED BRUSHED NICKEL-SILVER EMI SHIELD FRAME FENCE
  // ============================================================================
  // Realistic stepped polygon enclosure framing U1 SoC + U201/U202 LPDDR5X (matching target render!)
  const buildStampedShieldFence = () => {
    const wallH = 0.25;
    const wallT = 0.095;
    // Closed perimeter path with realistic dog-leg jog around upper-right & lower-right
    const pts = [
      [-2.18, -1.78],
      [1.88, -1.78],
      [1.88, -1.18],
      [3.46, -1.18],
      [3.46, 2.66],
      [-2.18, 2.66],
      [-2.18, -1.78],
    ];

    const fenceGrp = new Group();
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, z1] = pts[i];
      const [x2, z2] = pts[i + 1];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz) + wallT;
      const angle = Math.atan2(dz, dx);

      const segGeo = trackGeo(new RoundedBoxGeometry(len, wallH, wallT, bevelSegs, 0.018));
      const seg = new Mesh(segGeo, brushedNickelMat);
      seg.position.set((x1 + x2) / 2, pcbTopY + wallH / 2, (z1 + z2) / 2);
      seg.rotation.y = -angle;
      seg.castShadow = true;
      seg.receiveShadow = true;
      fenceGrp.add(seg);

      // Top inward-folded stamped lip flange (authentic sheet-metal EMI can retention rim!)
      const lipGeo = trackGeo(new RoundedBoxGeometry(len - 0.04, 0.028, wallT + 0.075, 2, 0.01));
      const lip = new Mesh(lipGeo, brushedNickelMat);
      lip.position.set((x1 + x2) / 2, pcbTopY + wallH - 0.014, (z1 + z2) / 2);
      lip.rotation.y = -angle;
      lip.castShadow = true;
      fenceGrp.add(lip);

      // Solder castellations & gold PCB ground pads along the shield skirt
      const tabs = Math.max(3, Math.floor(len / 0.42));
      for (let t = 1; t < tabs; t++) {
        const f = t / tabs;
        const tx = x1 + dx * f;
        const tz = z1 + dz * f;
        pcbPainter.paintSmdFootprint(tx, tz, 0.14, 0.14, true);
      }
    }
    root.add(fenceGrp);
  };
  buildStampedShieldFence();

  // ============================================================================
  // 5. 4-PHASE VRM BUCK POWER STAGE (R22 INDUCTORS, DrMOS QFNs, PMIC, MLCC BANKS)
  // ============================================================================
  const r22Maps = createInductorTopTextures('R22', maxAnisotropy);
  disposables.push(r22Maps.map, r22Maps.normalMap);
  const inductorMat = trackMat(
    new MeshStandardMaterial({
      map: r22Maps.map,
      normalMap: r22Maps.normalMap,
      color: new Color(0xffffff),
      metalness: 0.16,
      roughness: 0.58,
      envMapIntensity: 0.95,
    })
  );

  const qfnMaps = createEpoxyChipTexture(['MP8796', 'DrMOS', '50A'], maxAnisotropy);
  disposables.push(qfnMaps.map, qfnMaps.normalMap);
  const qfnMat = trackMat(
    new MeshStandardMaterial({
      map: qfnMaps.map,
      normalMap: qfnMaps.normalMap,
      metalness: 0.1,
      roughness: 0.42,
    })
  );

  const vrmZ = [-1.28, -0.38, 0.52, 1.42];
  const qfnLeadPositions = [];

  vrmZ.forEach((vz) => {
    // R22 Molded Powdered-Iron Alloy Power Inductor (PL1–PL4)
    const indW = 0.68;
    const indH = 0.34;
    const indX = -2.94;
    pcbPainter.paintSmdFootprint(indX, vz, indW + 0.08, indW * 0.65, true);

    const indMesh = new Mesh(trackGeo(new RoundedBoxGeometry(indW, indH, indW, bevelSegs, 0.045)), inductorMat);
    indMesh.position.set(indX, pcbTopY + indH / 2 + 0.008, vz);
    indMesh.castShadow = true;
    indMesh.receiveShadow = true;
    root.add(indMesh);

    // Tinned copper wrap-around side terminals on each R22 choke
    [-1, 1].forEach((dir) => {
      const term = new Mesh(trackGeo(new RoundedBoxGeometry(0.06, 0.14, indW * 0.58, 2, 0.012)), solderTinSilverMat);
      term.position.set(indX + dir * (indW / 2 + 0.01), pcbTopY + 0.07, vz);
      root.add(term);
    });

    // Companion QFN-32 DrMOS Power Stage (PU1–PU4)
    const qX = -3.82;
    const qW = 0.48;
    const qH = 0.085;
    const qMesh = new Mesh(trackGeo(new RoundedBoxGeometry(qW, qH, qW, bevelSegs, 0.015)), qfnMat);
    qMesh.position.set(qX, pcbTopY + qH / 2, vz);
    qMesh.castShadow = true;
    qMesh.receiveShadow = true;
    root.add(qMesh);

    // 28 Perimeter QFN leadframe tinned pins
    for (let p = -3; p <= 3; p++) {
      const po = p * 0.056;
      qfnLeadPositions.push({ x: qX - qW / 2 - 0.01, z: vz + po, rot: 0 });
      qfnLeadPositions.push({ x: qX + qW / 2 + 0.01, z: vz + po, rot: 0 });
      qfnLeadPositions.push({ x: qX + po, z: vz - qW / 2 - 0.01, rot: Math.PI / 2 });
      qfnLeadPositions.push({ x: qX + po, z: vz + qW / 2 + 0.01, rot: Math.PI / 2 });
    }

    // Output decoupling 0402 MLCC pair cleanly centered between R22 choke (-2.53) and EMI fence (-2.265)
    addMlcc(-2.39, vz - 0.165, '0402', false);
    addMlcc(-2.39, vz + 0.165, '0402', false);

    // Input decoupling 0402 MLCC pair & gate-drive resistor cleanly spaced left/below DrMOS
    addMlcc(-4.30, vz - 0.13, '0402', true);
    addMlcc(-4.30, vz + 0.13, '0402', true);
    addResistor(-3.82, vz + 0.38, true);
  });

  // Polymer Tantalum Bulk VRM Capacitors along top & bottom of VRM rail
  addTantalum(-2.92, -1.98, true);
  addTantalum(-2.92, 2.12, true);
  addTantalum(-3.82, 2.12, true);

  // Master PMIC Integrated Circuit (U301 at upper-left VRM zone) + auxiliary PMIC (U302 at right)
  const pmicMaps = createEpoxyChipTexture(['PM8550', 'QUALCOMM', 'PWR-CTRL'], maxAnisotropy);
  disposables.push(pmicMaps.map, pmicMaps.normalMap);
  const pmicMat = trackMat(
    new MeshStandardMaterial({
      map: pmicMaps.map,
      normalMap: pmicMaps.normalMap,
      metalness: 0.09,
      roughness: 0.42,
    })
  );

  [
    { x: -3.82, z: -2.36, w: 0.78, d: 0.78 },
    { x: 4.38, z: 0.55, w: 0.66, d: 0.66 },
    { x: 4.38, z: -0.95, w: 0.54, d: 0.54 },
  ].forEach((ic) => {
    const m = new Mesh(trackGeo(new RoundedBoxGeometry(ic.w, 0.095, ic.d, bevelSegs, 0.018)), pmicMat);
    m.position.set(ic.x, pcbTopY + 0.052, ic.z);
    m.castShadow = true;
    m.receiveShadow = true;
    root.add(m);

    for (let p = -4; p <= 4; p++) {
      const po = p * (ic.w * 0.09);
      qfnLeadPositions.push({ x: ic.x - ic.w / 2 - 0.01, z: ic.z + po, rot: 0 });
      qfnLeadPositions.push({ x: ic.x + ic.w / 2 + 0.01, z: ic.z + po, rot: 0 });
      qfnLeadPositions.push({ x: ic.x + po, z: ic.z - ic.d / 2 - 0.01, rot: Math.PI / 2 });
      qfnLeadPositions.push({ x: ic.x + po, z: ic.z + ic.d / 2 + 0.01, rot: Math.PI / 2 });
    }
  });

  // Populate dense, realistic decoupling & ESD filtering SMD arrays across the mainboard
  for (let i = 0; i < 14; i++) {
    addMlcc(-1.55 + i * 0.22, -1.50, '0402', false);
    addMlcc(-1.55 + i * 0.22, 2.28, '0402', false);
  }
  for (let i = 0; i < 10; i++) {
    addMlcc(-1.92, -0.95 + i * 0.28, '0402', true);
    if (i < 5) {
      addMlcc(4.38, 1.32 + i * 0.24, '0402', true);
    }
    addResistor(3.78, -0.4 + i * 0.26, true);
  }
  // Front-left ESD filter bank — positioned cleanly right of CN2 ZIF FPC connector & ribbon insertion corridor (x >= -2.24)
  for (let i = 0; i < 5; i++) {
    addMlcc(-2.24 + i * 0.32, 3.06, '0402', false);
    addResistor(-2.24 + i * 0.32, 3.36, true);
  }
  // Front-right high-density 0201 decoupling bank scaled with tier (non-overlapping X >= -0.62)
  const extraBanks = Math.round(tierConfig.smdRows);
  for (let r = 0; r < Math.min(3, extraBanks); r++) {
    for (let c = 0; c < 13; c++) {
      const bx = -0.62 + c * 0.31;
      const bz = 2.96 + r * 0.22;
      if (bx > 3.45) continue;
      addMlcc(bx, bz, '0201', c % 2 === 0);
    }
  }

  // Batch QFN perimeter tinned pins
  if (qfnLeadPositions.length > 0) {
    const pinGeo = trackGeo(new BoxGeometry(0.036, 0.03, 0.028));
    const pinInst = new InstancedMesh(pinGeo, solderTinSilverMat, qfnLeadPositions.length);
    qfnLeadPositions.forEach((p, idx) => {
      dummy.position.set(p.x, pcbTopY + 0.015, p.z);
      dummy.rotation.set(0, p.rot, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      pinInst.setMatrixAt(idx, dummy.matrix);
    });
    pinInst.instanceMatrix.needsUpdate = true;
    root.add(pinInst);
  }

  // ============================================================================
  // 6. SKIVED C11000 RAW COPPER HEATSINK FIN STACK, FLATTENED HEATPIPE & SPRINGS
  // ============================================================================
  const hsCenterX = 1.85;
  const hsCenterZ = -2.85;
  const hsSpanW = 3.56;
  const hsDepth = 0.96;

  // Machined raw copper coldplate base
  const hsBase = new Mesh(
    trackGeo(new RoundedBoxGeometry(hsSpanW + 0.16, 0.085, hsDepth, bevelSegs, 0.02)),
    rawCopperMat
  );
  hsBase.position.set(hsCenterX, pcbTopY + 0.055, hsCenterZ);
  hsBase.castShadow = true;
  hsBase.receiveShadow = true;
  root.add(hsBase);

  // Dense Skived C11000 Raw Copper Cooling Fin Array (high-poly RoundedBoxGeometry instanced!)
  const finThick = Math.min(0.024, (hsSpanW / finCount) * 0.44);
  const finHeight = 0.56;
  const finGeo = trackGeo(new RoundedBoxGeometry(finThick, finHeight, hsDepth - 0.04, Math.max(1, bevelSegs - 1), 0.005));
  const finInst = new InstancedMesh(finGeo, rawCopperMat, finCount);
  finInst.castShadow = true;
  finInst.receiveShadow = true;
  for (let i = 0; i < finCount; i++) {
    const fx = hsCenterX - hsSpanW / 2 + (i / Math.max(1, finCount - 1)) * hsSpanW;
    dummy.position.set(fx, pcbTopY + 0.095 + finHeight / 2, hsCenterZ);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    finInst.setMatrixAt(i, dummy.matrix);
  }
  finInst.instanceMatrix.needsUpdate = true;
  root.add(finInst);

  // Flattened Oval Sintered C11000 Copper Heatpipe soldered atop the fin stack
  const pipeLen = hsSpanW + 0.46;
  const pipeCurve = new CatmullRomCurve3([
    new Vector3(hsCenterX - pipeLen / 2, 0, 0),
    new Vector3(hsCenterX, 0, 0),
    new Vector3(hsCenterX + pipeLen / 2, 0, 0),
  ]);
  const pipeRadialSegs = Math.round(32 * Math.min(1.8, segMult));
  const pipeGeo = trackGeo(new TubeGeometry(pipeCurve, Math.round(48 * segMult), 0.19, pipeRadialSegs, false));
  const pipeMesh = new Mesh(pipeGeo, sinteredCopperPipeMat);
  pipeMesh.position.set(0, pcbTopY + 0.095 + finHeight + 0.055, hsCenterZ);
  pipeMesh.scale.set(1.0, 0.46, 1.55); // flattened oval thermal heatpipe profile!
  pipeMesh.castShadow = true;
  pipeMesh.receiveShadow = true;
  root.add(pipeMesh);

  // Tapered pinched/sintered copper heatpipe end-caps
  [-1, 1].forEach((dir) => {
    const tip = new Mesh(trackGeo(new SphereGeometry(0.19, 24, 16)), sinteredCopperPipeMat);
    tip.position.set(hsCenterX + dir * (pipeLen / 2), pcbTopY + 0.095 + finHeight + 0.055, hsCenterZ);
    tip.scale.set(0.85, 0.44, 1.48);
    tip.castShadow = true;
    root.add(tip);
  });

  // Two CNC Copper Mounting Ears + Spring-Loaded Stainless Retention Screws (at x = -0.35 and x = 4.05, overlapping solidly into hsBase!)
  [-0.35, 4.05].forEach((mx) => {
    const ear = new Mesh(trackGeo(new RoundedBoxGeometry(0.82, 0.075, 0.56, bevelSegs, 0.02)), rawCopperMat);
    ear.position.set(mx, pcbTopY + 0.05, hsCenterZ);
    ear.castShadow = true;
    ear.receiveShadow = true;
    root.add(ear);

    // Stainless shoulder screw shaft
    const shaft = new Mesh(trackGeo(new CylinderGeometry(0.068, 0.068, 0.52, 24)), stainlessMat);
    shaft.position.set(mx, pcbTopY + 0.28, hsCenterZ);
    shaft.castShadow = true;
    root.add(shaft);

    // Machined Phillips/Torx flange screw head
    const head = new Mesh(trackGeo(new CylinderGeometry(0.165, 0.165, 0.075, 32)), stainlessMat);
    head.position.set(mx, pcbTopY + 0.54, hsCenterZ);
    head.castShadow = true;
    root.add(head);

    // Recessed dark Torx star socket on screw top
    const socket = new Mesh(trackGeo(new CylinderGeometry(0.065, 0.065, 0.08, 6)), darkAnodizedMat);
    socket.position.set(mx, pcbTopY + 0.546, hsCenterZ);
    root.add(socket);

    // Real 3D Helical Stainless Compression Coil Spring wrapped around the screw shaft!
    const helix = createHelixCurve(0.125, 0.39, 6.5, Math.round(130 * Math.min(1.6, segMult)));
    const springGeo = trackGeo(new TubeGeometry(helix, Math.round(150 * segMult), 0.022, Math.max(8, Math.round(12 * segMult)), false));
    const springMesh = new Mesh(springGeo, stainlessMat);
    springMesh.position.set(mx, pcbTopY + 0.095, hsCenterZ);
    springMesh.castShadow = true;
    root.add(springMesh);
  });

  // ============================================================================
  // 7. BOARD-EDGE HIGH-DETAIL I/O CONNECTORS (USB-C J1, 24-PIN ZIF FPC CN2, J2)
  // ============================================================================
  // 7a. Rolled Stainless-Steel USB Type-C Receptacle (J1 flush with left board edge x = -5.28, z = 0.45)
  const usbcGrp = new Group();
  usbcGrp.position.set(-5.28, pcbTopY, 0.45);
  const usbcOuterShape = createFrameRectShape(0.92, 0.34, 0.83, 0.25, 0.16, 0.12);
  const usbcShellGeo = trackGeo(
    new ExtrudeGeometry(usbcOuterShape, {
      depth: 0.78,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.015,
      bevelSegments: bevelSegs,
    })
  );
  // Extrude runs along +Z; rotate so opening faces -X (left edge of board!)
  usbcShellGeo.rotateY(-Math.PI / 2);
  const usbcShell = new Mesh(usbcShellGeo, stainlessMat);
  usbcShell.position.set(0.38, 0.18, 0);
  usbcShell.castShadow = true;
  usbcShell.receiveShadow = true;
  usbcGrp.add(usbcShell);

  // Inner dark LCP USB-C tongue + 12 top/12 bottom gold contact pins
  const tongue = new Mesh(trackGeo(new BoxGeometry(0.62, 0.045, 0.64)), chipResistorBlackMat);
  tongue.position.set(0.05, 0.18, 0);
  usbcGrp.add(tongue);
  root.add(usbcGrp);

  // 7b. 24-Pin ZIF FPC Ribbon Connector (CN2 at front-left x = -3.55, z = 2.82 — cream LCP + black flip latch!)
  const fpcHousingMat = trackMat(
    new MeshStandardMaterial({
      color: new Color(0xdcd3c1), // authentic natural cream-ivory high-temp LCP connector polymer
      metalness: 0.04,
      roughness: 0.48,
    })
  );
  const fpcBody = new Mesh(trackGeo(new RoundedBoxGeometry(1.18, 0.13, 0.34, bevelSegs, 0.018)), fpcHousingMat);
  fpcBody.position.set(-3.55, pcbTopY + 0.065, 2.82);
  fpcBody.castShadow = true;
  fpcBody.receiveShadow = true;
  root.add(fpcBody);

  const fpcLatch = new Mesh(trackGeo(new RoundedBoxGeometry(1.06, 0.06, 0.15, 2, 0.012)), chipResistorBlackMat);
  fpcLatch.position.set(-3.55, pcbTopY + 0.11, 2.94);
  fpcLatch.castShadow = true;
  root.add(fpcLatch);

  // 24 fine-pitch gold FPC contact leads
  const fpcPinGeo = trackGeo(new BoxGeometry(0.018, 0.03, 0.12));
  const fpcPins = new InstancedMesh(fpcPinGeo, enigGoldMat, 24);
  for (let i = 0; i < 24; i++) {
    const px = -3.55 - 0.48 + (i / 23) * 0.96;
    dummy.position.set(px, pcbTopY + 0.015, 2.63);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    fpcPins.setMatrixAt(i, dummy.matrix);
    pcbPainter.paintSmdFootprint(px, 2.63, 0.02, 0.1, false);
  }
  fpcPins.instanceMatrix.needsUpdate = true;
  root.add(fpcPins);

  // 7c. Auxiliary Upper-Left Mezzanine / Fan Header Socket (J2 at x = -4.65, z = -1.65)
  const auxShell = new Mesh(trackGeo(new RoundedBoxGeometry(0.66, 0.24, 0.88, bevelSegs, 0.02)), stainlessMat);
  auxShell.position.set(-4.85, pcbTopY + 0.12, -1.55);
  auxShell.castShadow = true;
  auxShell.receiveShadow = true;
  root.add(auxShell);

  // ============================================================================
  // 8. HIGH-POLY BATCHED INSTANCED SMD PASSIVES, 3D SOLDER MENISCI & BGA BALLS
  // ============================================================================
  // Finalize the 2K Mainboard PCB PBR maps now that all SMD gold ENIG footprints are painted!
  const pcbMaps = pcbPainter.finalize();
  disposables.push(pcbMaps.map, pcbMaps.normalMap, pcbMaps.roughnessMap, pcbMaps.metalnessMap);

  const pcbTopMat = trackMat(
    new MeshPhysicalMaterial({
      map: pcbMaps.map,
      normalMap: pcbMaps.normalMap,
      roughnessMap: pcbMaps.roughnessMap,
      metalnessMap: pcbMaps.metalnessMap,
      roughness: 1.0,
      metalness: 1.0,
      clearcoat: 0.04,
      clearcoatRoughness: 0.55,
      envMapIntensity: 0.92,
    })
  );

  // Top & Bottom matte-black PCB skins with rounded r=0.21 corners & normalized [0..1] UVs (zero sharp corner overhang!)
  const makeRoundedPcbSkinGeo = (flipDown = false) => {
    const skinW = boardW - 0.02;
    const skinD = boardD - 0.02;
    const geo = new ShapeGeometry(createRoundedRectShape(skinW, skinD, 0.21), 10);
    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const sx = pos.getX(i);
      const sy = pos.getY(i);
      // After rotateX(-PI/2): worldX = sx, worldZ = -sy; PlaneGeometry mapped u=(x+W/2)/W, v=(y+D/2)/D
      uv.setXY(i, (sx + skinW / 2) / skinW, (sy + skinD / 2) / skinD);
    }
    uv.needsUpdate = true;
    geo.rotateX(flipDown ? Math.PI / 2 : -Math.PI / 2);
    return trackGeo(geo);
  };

  const pcbSkinGeo = makeRoundedPcbSkinGeo(false);
  const pcbTopMesh = new Mesh(pcbSkinGeo, pcbTopMat);
  pcbTopMesh.position.y = pcbTopY + 0.001;
  pcbTopMesh.receiveShadow = true;
  root.add(pcbTopMesh);

  const pcbBottomMat = trackMat(
    new MeshStandardMaterial({
      color: new Color(0x111317),
      roughness: 0.5,
      metalness: 0.15,
    })
  );
  const pcbBotGeo = makeRoundedPcbSkinGeo(true);
  const pcbBottomMesh = new Mesh(pcbBotGeo, pcbBottomMat);
  pcbBottomMesh.position.y = pcbBottomY - 0.001;
  root.add(pcbBottomMesh);

  // 8a. Instanced High-Tessellation Chamfered MLCC Bodies + Dual Silver End-Caps + 3D Solder Fillets
  if (mlccList.length > 0) {
    const mlccSub = Math.max(2, Math.round(4 * segMult));
    const bodyGeo = trackGeo(new RoundedBoxGeometry(0.62, 1.0, 1.0, mlccSub, 0.12));
    const capGeo = trackGeo(new RoundedBoxGeometry(0.22, 1.03, 1.03, mlccSub, 0.1));
    // Curved solder fillet meniscus wedge at each end!
    const filletGeo = trackGeo(new SphereGeometry(0.24, Math.max(8, Math.round(16 * segMult)), Math.max(6, Math.round(12 * segMult))));

    const tanItems = mlccList.filter((m) => !m.dark);
    const darkItems = mlccList.filter((m) => m.dark);

    const buildMlccGroup = (items, bodyMat) => {
      if (items.length === 0) return;
      const bodyInst = new InstancedMesh(bodyGeo, bodyMat, items.length);
      const capInst = new InstancedMesh(capGeo, solderTinSilverMat, items.length * 2);
      const filletInst = new InstancedMesh(filletGeo, solderTinSilverMat, items.length * 2);
      bodyInst.castShadow = true;
      bodyInst.receiveShadow = true;
      capInst.castShadow = true;

      items.forEach((m, idx) => {
        // Ceramic body
        dummy.position.set(m.x, m.y + m.hgt / 2, m.z);
        dummy.rotation.set(0, m.rotY, 0);
        dummy.scale.set(m.len, m.hgt, m.wid);
        dummy.updateMatrix();
        bodyInst.setMatrixAt(idx, dummy.matrix);

        // Two silver nickel-tin end terminations + 3D solder menisci
        const cosR = Math.cos(m.rotY);
        const sinR = Math.sin(m.rotY);
        [-1, 1].forEach((side, sIdx) => {
          const off = side * m.len * 0.39;
          const cx = m.x + cosR * off;
          const cz = m.z - sinR * off;
          dummy.position.set(cx, m.y + m.hgt / 2, cz);
          dummy.rotation.set(0, m.rotY, 0);
          dummy.scale.set(m.len, m.hgt, m.wid);
          dummy.updateMatrix();
          capInst.setMatrixAt(idx * 2 + sIdx, dummy.matrix);

          const fOff = side * m.len * 0.48;
          dummy.position.set(m.x + cosR * fOff, m.y + m.hgt * 0.24, m.z - sinR * fOff);
          dummy.scale.set(m.len * 0.85, m.hgt * 1.05, m.wid * 1.9);
          dummy.updateMatrix();
          filletInst.setMatrixAt(idx * 2 + sIdx, dummy.matrix);
        });
      });

      bodyInst.instanceMatrix.needsUpdate = true;
      capInst.instanceMatrix.needsUpdate = true;
      filletInst.instanceMatrix.needsUpdate = true;
      root.add(bodyInst, capInst, filletInst);
    };

    buildMlccGroup(tanItems, mlccCeramicTanMat);
    buildMlccGroup(darkItems, mlccDarkCeramicMat);
  }

  // 8b. Instanced SMD Thick-Film Chip Resistors
  if (resistorList.length > 0) {
    const rBodyGeo = trackGeo(new RoundedBoxGeometry(0.64, 1.0, 1.0, 2, 0.08));
    const rCapGeo = trackGeo(new RoundedBoxGeometry(0.21, 1.04, 1.02, 2, 0.08));
    const rBodyInst = new InstancedMesh(rBodyGeo, chipResistorBlackMat, resistorList.length);
    const rCapInst = new InstancedMesh(rCapGeo, solderTinSilverMat, resistorList.length * 2);
    rBodyInst.castShadow = true;

    resistorList.forEach((m, idx) => {
      dummy.position.set(m.x, m.y + m.hgt / 2, m.z);
      dummy.rotation.set(0, m.rotY, 0);
      dummy.scale.set(m.len, m.hgt, m.wid);
      dummy.updateMatrix();
      rBodyInst.setMatrixAt(idx, dummy.matrix);

      const cosR = Math.cos(m.rotY);
      const sinR = Math.sin(m.rotY);
      [-1, 1].forEach((side, sIdx) => {
        const off = side * m.len * 0.39;
        dummy.position.set(m.x + cosR * off, m.y + m.hgt / 2, m.z - sinR * off);
        dummy.rotation.set(0, m.rotY, 0);
        dummy.scale.set(m.len, m.hgt, m.wid);
        dummy.updateMatrix();
        rCapInst.setMatrixAt(idx * 2 + sIdx, dummy.matrix);
      });
    });
    rBodyInst.instanceMatrix.needsUpdate = true;
    rCapInst.instanceMatrix.needsUpdate = true;
    root.add(rBodyInst, rCapInst);
  }

  // 8c. Molded Polymer Tantalum Bulk Capacitors (with silver '+' anode polarity bar)
  tantalumList.forEach((t) => {
    const grp = new Group();
    grp.position.set(t.x, t.y, t.z);
    grp.rotation.y = t.rotY;

    const body = new Mesh(trackGeo(new RoundedBoxGeometry(t.len, t.hgt, t.wid, bevelSegs, 0.02)), tantalumPolymerMat);
    body.position.y = t.hgt / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    grp.add(body);

    const stripe = new Mesh(trackGeo(new BoxGeometry(t.len * 0.16, 0.006, t.wid * 0.86)), brushedNickelMat);
    stripe.position.set(t.len * 0.32, t.hgt + 0.002, 0);
    grp.add(stripe);

    [-1, 1].forEach((dir) => {
      const lead = new Mesh(trackGeo(new BoxGeometry(0.05, t.hgt * 0.45, t.wid * 0.62)), solderTinSilverMat);
      lead.position.set(dir * (t.len / 2 + 0.01), t.hgt * 0.23, 0);
      grp.add(lead);
    });
    root.add(grp);
  });

  // 8d. High-Tessellation 3D Eutectic Tin-Silver BGA Solder Ball Matrix (Drives multi-million-triangle hardware vertex load!)
  if (bgaBalls.length > 0) {
    const ballGeo = trackGeo(new SphereGeometry(1.0, bgaSegW, bgaSegH));
    const ballInst = new InstancedMesh(ballGeo, solderTinSilverMat, bgaBalls.length);
    ballInst.castShadow = tierConfig.bgaShadows;
    ballInst.receiveShadow = true;

    bgaBalls.forEach((b, idx) => {
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(b.r, b.r * 0.86, b.r); // realistic reflow-squashed eutectic BGA ball profile!
      dummy.updateMatrix();
      ballInst.setMatrixAt(idx, dummy.matrix);
    });
    ballInst.instanceMatrix.needsUpdate = true;
    root.add(ballInst);
  }

  return {
    group: root,
    siliconDieMat,
    focalPoint: new Vector3(socX, subTopY + dieH, socZ),
    setThermalLoad() {
      // Mainboard SoC die relies strictly on thin-film interference iridescence (no synthetic emissive glow)
    },
    dispose() {
      for (const item of disposables) {
        if (item && typeof item.dispose === 'function') item.dispose();
      }
    },
  };
}
