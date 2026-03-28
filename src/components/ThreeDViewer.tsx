import { Canvas } from '@react-three/fiber';
import { OrbitControls, Environment, ContactShadows, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import { useMemo } from 'react';

interface ThreeDViewerProps {
  colorHex: string;
  type: string;
  fabricType?: string;
}

function getFabricProperties(type: string, fabricType: string = '') {
  const combined = (type + ' ' + fabricType).toLowerCase();
  
  let roughness = 0.7;
  let metalness = 0.1;
  let textureType = 'cotton';
  let drapeFactor = 0.5;

  if (combined.includes('silk') || combined.includes('satin')) {
    roughness = 0.2;
    metalness = 0.4;
    textureType = 'silk';
    drapeFactor = 1.0;
  } else if (combined.includes('denim') || combined.includes('jeans')) {
    roughness = 0.9;
    metalness = 0.0;
    textureType = 'denim';
    drapeFactor = 0.1;
  } else if (combined.includes('wool') || combined.includes('knit') || combined.includes('sweater')) {
    roughness = 0.95;
    metalness = 0.0;
    textureType = 'wool';
    drapeFactor = 0.2;
  } else if (combined.includes('leather')) {
    roughness = 0.3;
    metalness = 0.3;
    textureType = 'leather';
    drapeFactor = 0.1;
  }

  return { roughness, metalness, textureType, drapeFactor };
}

function applyDrape(geometry: THREE.BufferGeometry, drapeFactor: number) {
  if (!geometry.attributes.position) return;
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  
  geometry.computeBoundingBox();
  const bbox = geometry.boundingBox;
  if (!bbox) return;
  
  const height = bbox.max.y - bbox.min.y;
  if (height === 0) return;
  
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    
    const foldFrequency = 4 + drapeFactor * 6;
    const foldAmplitude = 0.06 * drapeFactor;
    
    const normalizedY = (bbox.max.y - v.y) / height;
    const heightFactor = Math.max(0, normalizedY - 0.1) * 1.2;

    const angle = Math.atan2(v.z, v.x);
    const fold = Math.sin(angle * foldFrequency + v.y * 2) * foldAmplitude * heightFactor;
    
    const length = Math.sqrt(v.x * v.x + v.z * v.z);
    if (length > 0) {
      v.x += (v.x / length) * fold;
      v.z += (v.z / length) * fold;
    }
    
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geometry.computeVertexNormals();
  pos.needsUpdate = true;
}

function createFabricTexture(textureType: string) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 512, 512);

  if (textureType === 'silk') {
    // Subtle sheen variation using a gradient
    const grad = ctx.createLinearGradient(0, 0, 512, 512);
    grad.addColorStop(0, 'rgba(255,255,255,0.05)');
    grad.addColorStop(0.5, 'rgba(0,0,0,0.05)');
    grad.addColorStop(1, 'rgba(255,255,255,0.05)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);

    // Fine threads
    ctx.fillStyle = 'rgba(0,0,0,0.02)';
    for(let i=0; i<512; i+=2) {
      ctx.fillRect(0, i, 512, 1);
    }
    // Wavy sheen
    for(let x=0; x<512; x+=1) {
      ctx.fillStyle = `rgba(255,255,255,${(Math.sin(x * 0.05) + 1) * 0.015})`;
      ctx.fillRect(x, 0, 1, 512);
    }
  } else if (textureType === 'denim') {
    // Pronounced cross-hatch weave pattern
    ctx.lineWidth = 1.5;
    // Darker diagonal threads
    ctx.strokeStyle = 'rgba(0,0,0,0.15)';
    for (let i = -512; i < 1024; i += 4) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 512, 512);
      ctx.stroke();
    }
    // Lighter cross threads
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    for (let i = -512; i < 1024; i += 4) {
      ctx.beginPath();
      ctx.moveTo(i, 512);
      ctx.lineTo(i + 512, 0);
      ctx.stroke();
    }
  } else if (textureType === 'wool') {
    // Random tuft variations
    for (let i = 0; i < 15000; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      const r = Math.random() * 3 + 1;
      ctx.fillStyle = `rgba(0,0,0,${Math.random() * 0.1})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      // Add some fiber lines
      if (Math.random() > 0.5) {
        ctx.strokeStyle = `rgba(0,0,0,${Math.random() * 0.08})`;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + (Math.random() - 0.5) * 10, y + (Math.random() - 0.5) * 10);
        ctx.stroke();
      }
    }
  } else if (textureType === 'leather') {
    // Slight grain or pebbled effect
    for (let i = 0; i < 20000; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      const r = Math.random() * 4 + 2;
      
      const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, `rgba(255,255,255,${Math.random() * 0.05})`);
      grad.addColorStop(0.8, `rgba(0,0,0,${Math.random() * 0.05})`);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Cotton / Weave - refined weave pattern to be more visible
    ctx.fillStyle = 'rgba(0,0,0,0.08)';
    // tighter weave
    for (let i = 0; i < 512; i += 4) {
      ctx.fillRect(i, 0, 1, 512); // vertical
      ctx.fillRect(0, i, 512, 1); // horizontal
    }
    // Add micro-variation (checkerboard-like)
    for (let x = 0; x < 512; x += 4) {
      for (let y = 0; y < 512; y += 4) {
        if ((x + y) % 8 === 0) {
          ctx.fillStyle = 'rgba(0,0,0,0.05)';
          ctx.fillRect(x, y, 2, 2);
        } else {
          ctx.fillStyle = 'rgba(255,255,255,0.05)';
          ctx.fillRect(x, y, 2, 2);
        }
      }
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(3, 3);
  texture.needsUpdate = true;
  return texture;
}

function StylizedClothing({ colorHex, type, fabricType }: ThreeDViewerProps) {
  const { roughness, metalness, textureType, drapeFactor } = useMemo(
    () => getFabricProperties(type, fabricType),
    [type, fabricType]
  );

  const fabricTexture = useMemo(() => createFabricTexture(textureType), [textureType]);

  const material = useMemo(
    () => new THREE.MeshStandardMaterial({ 
      color: colorHex, 
      roughness, 
      metalness,
      map: fabricTexture || undefined,
      bumpMap: fabricTexture || undefined,
      bumpScale: 0.005
    }),
    [colorHex, roughness, metalness, fabricTexture]
  );
  const darkMaterial = useMemo(
    () => new THREE.MeshStandardMaterial({ 
      color: '#1a1a1a', 
      roughness: 0.9,
      map: fabricTexture || undefined
    }),
    [fabricTexture]
  );
  const accentMaterial = useMemo(
    () => {
      const color = new THREE.Color(colorHex);
      color.multiplyScalar(0.8); // slightly darker for accents like belts/collars
      return new THREE.MeshStandardMaterial({ 
        color, 
        roughness, 
        metalness,
        map: fabricTexture || undefined,
        bumpMap: fabricTexture || undefined,
        bumpScale: 0.005
      });
    },
    [colorHex, roughness, metalness, fabricTexture]
  );
  
  const typeLower = type.toLowerCase();
  const isDress = typeLower.includes('dress') || typeLower.includes('gown');
  const isPants = typeLower.includes('pant') || typeLower.includes('jeans') || typeLower.includes('trouser');
  const isSkirt = typeLower.includes('skirt');
  const isJacket = typeLower.includes('jacket') || typeLower.includes('coat') || typeLower.includes('blazer');

  const dressSkirtGeometry = useMemo(() => {
    const pts = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      // Subtle flare curve: starts at 0.35, ends at 1.0, with a slight outward curve
      const r = 0.35 + 0.4 * t + 0.25 * Math.pow(t, 2);
      const y = -1.6 * t; // height is 1.6
      pts.push(new THREE.Vector2(r, y));
    }
    const geo = new THREE.LatheGeometry(pts, 64);
    applyDrape(geo, drapeFactor);
    return geo;
  }, [drapeFactor]);

  const skirtGeometry = useMemo(() => {
    const geo = new THREE.CylinderGeometry(0.4, 0.8, 1.5, 64, 16);
    applyDrape(geo, drapeFactor);
    return geo;
  }, [drapeFactor]);

  const shirtTorsoGeometry = useMemo(() => {
    const geo = new THREE.CylinderGeometry(0.55, 0.5, 1.5, 64, 16);
    geo.scale(1, 1, 0.6);
    applyDrape(geo, drapeFactor);
    return geo;
  }, [drapeFactor]);

  const pantsLegGeometry = useMemo(() => {
    const geo = new THREE.CylinderGeometry(0.24, 0.18, 1.4, 32, 16);
    applyDrape(geo, drapeFactor);
    return geo;
  }, [drapeFactor]);
  
  const sleeveGeometry = useMemo(() => {
    const geo = new THREE.CylinderGeometry(0.22, 0.14, 1.1, 32, 16);
    applyDrape(geo, drapeFactor);
    return geo;
  }, [drapeFactor]);

  if (isDress) {
    return (
      <group position={[0, 0.2, 0]}>
        {/* Bodice */}
        <mesh material={material} position={[0, 0.6, 0]}>
          <cylinderGeometry args={[0.4, 0.35, 1.2, 32]} />
        </mesh>
        {/* Waistband / Belt */}
        <mesh material={accentMaterial} position={[0, 0, 0]}>
          <cylinderGeometry args={[0.36, 0.36, 0.15, 32]} />
        </mesh>
        {/* Skirt with subtle flare */}
        <mesh material={material} position={[0, -0.05, 0]} geometry={dressSkirtGeometry} />
      </group>
    );
  }

  if (isPants) {
    return (
      <group position={[0, 0.4, 0]}>
        {/* Waistband */}
        <mesh material={accentMaterial} position={[0, 0.6, 0]}>
          <boxGeometry args={[1.05, 0.15, 0.65]} />
        </mesh>
        {/* Pelvis area */}
        <mesh material={material} position={[0, 0.25, 0]}>
          <boxGeometry args={[1.0, 0.6, 0.6]} />
        </mesh>
        {/* Left Leg */}
        <mesh material={material} position={[-0.26, -0.7, 0]} geometry={pantsLegGeometry} />
        {/* Right Leg */}
        <mesh material={material} position={[0.26, -0.7, 0]} geometry={pantsLegGeometry} />
      </group>
    );
  }

  if (isSkirt) {
    return (
      <group position={[0, 0, 0]}>
        {/* Waistband */}
        <mesh material={accentMaterial} position={[0, 0.7, 0]}>
          <cylinderGeometry args={[0.42, 0.42, 0.15, 32]} />
        </mesh>
        {/* Skirt Body */}
        <mesh material={material} position={[0, -0.1, 0]} geometry={skirtGeometry} />
      </group>
    );
  }

  if (isJacket) {
    return (
      <group position={[0, 0.2, 0]}>
        {/* Torso with curved shoulders */}
        <RoundedBox args={[1.2, 1.6, 0.55]} radius={0.15} smoothness={4} material={material} position={[0, 0, 0]} />
        {/* Open front gap (inner shirt) */}
        <mesh material={darkMaterial} position={[0, 0, 0.28]}>
          <boxGeometry args={[0.25, 1.6, 0.01]} />
        </mesh>
        {/* Left Sleeve */}
        <mesh material={material} position={[-0.75, 0.1, 0]} rotation={[0, 0, Math.PI / 8]}>
          <cylinderGeometry args={[0.22, 0.18, 1.4, 32]} />
        </mesh>
        {/* Right Sleeve */}
        <mesh material={material} position={[0.75, 0.1, 0]} rotation={[0, 0, -Math.PI / 8]}>
          <cylinderGeometry args={[0.22, 0.18, 1.4, 32]} />
        </mesh>
        {/* Collar */}
        <mesh material={accentMaterial} position={[0, 0.8, 0]}>
          <boxGeometry args={[0.7, 0.2, 0.4]} />
        </mesh>
      </group>
    );
  }

  // Default: Shirt/Top (form-fitting)
  return (
    <group position={[0, 0.2, 0]}>
      {/* Torso (flattened cylinder for a more natural, form-fitting look) */}
      <mesh material={material} position={[0, 0, 0]} geometry={shirtTorsoGeometry} />
      {/* Left Sleeve (tapered) */}
      <mesh material={material} position={[-0.65, 0.15, 0]} rotation={[0, 0, Math.PI / 5]} geometry={sleeveGeometry} />
      {/* Right Sleeve (tapered) */}
      <mesh material={material} position={[0.65, 0.15, 0]} rotation={[0, 0, -Math.PI / 5]} geometry={sleeveGeometry} />
      {/* Collar */}
      <mesh material={accentMaterial} position={[0, 0.75, 0]}>
        <cylinderGeometry args={[0.25, 0.28, 0.15, 32]} />
      </mesh>
      {/* Neck hole */}
      <mesh material={darkMaterial} position={[0, 0.83, 0]}>
        <cylinderGeometry args={[0.2, 0.2, 0.05, 32]} />
      </mesh>
    </group>
  );
}

export default function ThreeDViewer({ colorHex, type, fabricType }: ThreeDViewerProps) {
  return (
    <div className="w-full h-48 bg-neutral-950 rounded-xl overflow-hidden relative border border-neutral-800">
      <Canvas camera={{ position: [0, 0, 4.5], fov: 50 }}>
        <ambientLight intensity={0.5} />
        <spotLight position={[10, 10, 10]} angle={0.15} penumbra={1} intensity={1} castShadow />
        <StylizedClothing colorHex={colorHex} type={type} fabricType={fabricType} />
        <OrbitControls enableZoom={true} autoRotate autoRotateSpeed={2} />
        <Environment preset="city" />
        <ContactShadows position={[0, -1.5, 0]} opacity={0.4} scale={10} blur={2} far={4} />
      </Canvas>
      <div className="absolute bottom-2 right-2 text-[10px] text-neutral-500 bg-black/50 px-2 py-1 rounded-md pointer-events-none uppercase tracking-wider font-semibold">
        Drag to rotate
      </div>
    </div>
  );
}
