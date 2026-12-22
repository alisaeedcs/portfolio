import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { reduced } from './common'
import { QR_ROWS } from './qrMatrix'

// Each project is a soft, rounded, glossy object made of simple shapes. (`points` and `pointColor` on a part are
// leftovers from an earlier point-cloud version and aren't used.)
type Shape = 'blob' | 'dotbox' | 'window' | 'robot' | 'card' | 'qr'

interface Part {
  geo: THREE.BufferGeometry
  color: string
  roughness?: number
  clearcoatRoughness?: number
  clearcoat?: number
  emissive?: string
  emissiveIntensity?: number
  opacity?: number
  doubleSide?: boolean
  map?: THREE.Texture
  metalness?: number
  envMapIntensity?: number
  bumpMap?: THREE.Texture
  bumpScale?: number
  iridescence?: number
  iridescenceIOR?: number
  iridescenceThicknessRange?: [number, number]
  vertexColors?: boolean // shade the part using colours stored on its corners
  onClick?: (uv: THREE.Vector2) => void // a tap on this part, with the spot tapped in texture space
  points: number // how many points to scatter over this part's surface
  pointColor?: string // points can differ from the solid, e.g. a dark body with bright points
}

// XLeRobot, cartoon version: a stubby little three-tier cart with the real star on top, a pair of chunky black-sleeved
// arms and a camera mast with a cute face. The right arm holds a can, and a googly-eyed buddy peeks out between
// the arms. The cart is kept short so the top gets most of the attention.
function buildRobot(): Part[] {
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
  // rounded boxes are non-indexed while cylinders and capsules are indexed, and merging needs them to match
  const merge = (gs: THREE.BufferGeometry[]) => mergeGeometries(gs.map((g) => (g.index ? g.toNonIndexed() : g)))!
  const rbox = (w: number, h: number, d: number, r: number, x: number, y: number, z: number) => {
    const g = new RoundedBoxGeometry(w, h, d, 4, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001))
    g.translate(x, y, z)
    return g
  }
  const cylinder = (rt: number, rb: number, h: number, x: number, y: number, z: number) => {
    const g = new THREE.CylinderGeometry(rt, rb, h, 32)
    g.translate(x, y, z)
    return g
  }
  const ball = (r: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) => {
    const g = new THREE.SphereGeometry(r, 24, 18)
    g.scale(sx, sy, sz)
    g.translate(x, y, z)
    return g
  }
  // a capsule running from point a to point b, like a limb
  const limb = (a: THREE.Vector3, b: THREE.Vector3, r: number) => {
    const len = a.distanceTo(b)
    const g = new THREE.CapsuleGeometry(r, Math.max(0.001, len - 2 * r), 10, 20)
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize()))
    const mid = a.clone().add(b).multiplyScalar(0.5)
    g.translate(mid.x, mid.y, mid.z)
    return g
  }
  // a ring around a limb, perpendicular to `dir`
  const band = (at: THREE.Vector3, dir: THREE.Vector3, r: number, tube: number) => {
    const g = new THREE.TorusGeometry(r, tube, 10, 28)
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), dir.clone().normalize()))
    g.translate(at.x, at.y, at.z)
    return g
  }
  // A two-finger gripper at `at`, pointing along `dir`. It has a round wrist joint, a rounded palm, two chunky
  // fingers with pale grip pads and rounded tips, and a tiny wrist camera on top. `gap` is how far apart the fingers sit.
  const gripper = (at: THREE.Vector3, dir: THREE.Vector3, gap: number) => {
    const z = dir.clone().normalize()
    const x = V(0, 1, 0).cross(z).normalize()
    const y = z.clone().cross(x)
    const m = new THREE.Matrix4().makeBasis(x, y, z).setPosition(at)
    const place = (g: THREE.BufferGeometry) => g.applyMatrix4(m)
    const black: THREE.BufferGeometry[] = [ball(0.16, 0, 0, -0.03), rbox(0.32, 0.25, 0.24, 0.08, 0, 0, 0.14), rbox(0.12, 0.07, 0.14, 0.03, 0, 0.16, 0.16)]
    const pads: THREE.BufferGeometry[] = []
    for (const s of [-1, 1]) {
      black.push(rbox(0.09, 0.14, 0.36, 0.04, s * gap, 0, 0.42), ball(0.062, s * gap, 0, 0.6, 1, 1.1, 1.2))
      pads.push(rbox(0.022, 0.11, 0.24, 0.01, s * (gap - 0.055), 0, 0.45))
    }
    const lens = new THREE.CylinderGeometry(0.03, 0.03, 0.02, 16)
    lens.rotateX(Math.PI / 2)
    lens.translate(0, 0.16, 0.235)
    return { black: merge(black.map(place)), pads: merge(pads.map(place)), lens: place(lens) }
  }

  // the stubby cart
  const TOP = 1.7 // height of the top tray's floor
  const W = 1.9
  const D = 1.2
  const trays = [0.45, 1.07, TOP].map((y) =>
    merge([
      rbox(W, 0.08, D, 0.04, 0, y, 0),
      rbox(W, 0.2, 0.06, 0.03, 0, y + 0.12, D / 2 - 0.03),
      rbox(W, 0.2, 0.06, 0.03, 0, y + 0.12, -D / 2 + 0.03),
      rbox(0.06, 0.2, D, 0.03, W / 2 - 0.03, y + 0.12, 0),
      rbox(0.06, 0.2, D, 0.03, -W / 2 + 0.03, y + 0.12, 0),
    ]),
  )
  const posts: THREE.BufferGeometry[] = []
  for (const x of [-W / 2 + 0.1, W / 2 - 0.1]) {
    for (const z of [-D / 2 + 0.1, D / 2 - 0.1]) posts.push(cylinder(0.055, 0.055, TOP - 0.21, x, (0.41 + TOP + 0.2) / 2, z)) // from the underside of the bottom tray up; nothing hangs below it
  }
  // Proper caster wheels: a dark tyre, a lighter grey hub ring set inside it, a small cap in the middle, and a little
  // fork bracket holding the wheel under the cart.
  const tyres: THREE.BufferGeometry[] = []
  const hubs: THREE.BufferGeometry[] = []
  const caps: THREE.BufferGeometry[] = []
  const brackets: THREE.BufferGeometry[] = []
  const wheelDisc = (r: number, width: number, x: number, y: number, z: number) => {
    const g = new THREE.CylinderGeometry(r, r, width, 36)
    g.rotateZ(Math.PI / 2) // the wheel turns about the sideways axis
    g.translate(x, y, z)
    return g
  }
  for (const x of [-W / 2 + 0.15, W / 2 - 0.15]) {
    for (const z of [-D / 2 + 0.15, D / 2 - 0.15]) {
      tyres.push(wheelDisc(0.135, 0.1, x, 0.18, z))
      hubs.push(wheelDisc(0.088, 0.112, x, 0.18, z))
      caps.push(wheelDisc(0.035, 0.124, x, 0.18, z))
      brackets.push(rbox(0.022, 0.2, 0.11, 0.01, x - 0.068, 0.295, z), rbox(0.022, 0.2, 0.11, 0.01, x + 0.068, 0.295, z), rbox(0.17, 0.035, 0.13, 0.015, x, 0.398, z))
    }
  }

  // the top deck
  const bases = merge([
    rbox(1.0, 0.34, 0.8, 0.1, 0, TOP + 0.21, 0),
    cylinder(0.27, 0.27, 0.46, -0.5, TOP + 0.44, 0.02),
    cylinder(0.27, 0.27, 0.46, 0.5, TOP + 0.44, 0.02),
  ])
  const by = TOP + 0.62 // where the arms leave their bases
  // left arm: up and out, then bending over with the hand to the side
  const lS = V(-0.5, by, 0.02)
  const lE = V(-0.95, by + 0.85, 0.05)
  const lW = V(-1.65, by + 0.55, 0.3)
  // right arm: reaching forward with the hand around a can
  const rS = V(0.5, by, 0.02)
  const rE = V(1.0, by + 0.75, 0.05)
  const rW = V(0.8, by + 0.45, 0.9)
  // XLeRobot's arms, cartoon style: chunky dark links joined by boxy servos with silver horns, a few little cables,
  // and a two-finger gripper with a wrist camera on the end.
  const link = (a: THREE.Vector3, b: THREE.Vector3, w: number, d: number) => {
    const len = a.distanceTo(b)
    const g = new RoundedBoxGeometry(w, len, d, 4, Math.min(0.07, w / 2 - 0.001, d / 2 - 0.001))
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize()))
    const mid = a.clone().add(b).multiplyScalar(0.5)
    g.translate(mid.x, mid.y, mid.z)
    return g
  }
  // a boxy servo with a silver horn disc and a dark screw on each side
  const servo = (at: THREE.Vector3, size: number) => {
    const sides = [-1, 1]
    return {
      block: rbox(size, size * 0.9, size, 0.08, at.x, at.y, at.z),
      horns: sides.map((s) => {
        const g = new THREE.CylinderGeometry(size * 0.34, size * 0.34, 0.05, 24)
        g.rotateX(Math.PI / 2)
        g.translate(at.x, at.y, at.z + s * (size / 2 + 0.01))
        return g
      }),
      screws: sides.map((s) => ball(0.035, at.x, at.y, at.z + s * (size / 2 + 0.04))),
    }
  }
  // A thin cable running straight along the face of a link between two joints, lying right on the surface. The red
  // one (phase 0) and the white one (anything else) sit side by side on the side of the arm that faces the viewer.
  const wrap = (a: THREE.Vector3, b: THREE.Vector3, phase: number, r: number) => {
    const axis = b.clone().sub(a)
    const len = axis.length()
    axis.normalize()
    const side = V(0, 0, 1).sub(axis.clone().multiplyScalar(axis.z)).normalize()
    const across = axis.clone().cross(side)
    const off = side.multiplyScalar(r - 0.01).add(across.multiplyScalar(phase === 0 ? 0.035 : -0.035))
    const p0 = a.clone().add(axis.clone().multiplyScalar(len * 0.2)).add(off)
    const p1 = a.clone().add(axis.clone().multiplyScalar(len * 0.8)).add(off)
    return new THREE.TubeGeometry(new THREE.LineCurve3(p0, p1), 2, 0.016, 6)
  }

  const arms = { links: [] as THREE.BufferGeometry[], blocks: [] as THREE.BufferGeometry[], horns: [] as THREE.BufferGeometry[], screws: [] as THREE.BufferGeometry[], red: [] as THREE.BufferGeometry[], white: [] as THREE.BufferGeometry[] }
  const addArm = (S: THREE.Vector3, E: THREE.Vector3, Wr: THREE.Vector3) => {
    const dir = Wr.clone().sub(E).normalize()
    const wristAt = Wr.clone().sub(dir.clone().multiplyScalar(0.13))
    for (const [at, size] of [[S, 0.36], [E, 0.34], [wristAt, 0.26]] as [THREE.Vector3, number][]) {
      const s = servo(at, size)
      arms.blocks.push(s.block)
      arms.horns.push(...s.horns)
      arms.screws.push(...s.screws)
    }
    arms.links.push(link(S, E, 0.2, 0.22), link(E, wristAt, 0.17, 0.19))
    // one red and one white cable running along each arm
    arms.red.push(wrap(S, E, 0, 0.135), wrap(E, wristAt, 0, 0.115))
    arms.white.push(wrap(S, E, Math.PI, 0.135), wrap(E, wristAt, Math.PI, 0.115))
  }
  addArm(lS, lE, lW)
  addArm(rS, rE, rW)

  // the mast: a little ladder frame with a motor block at the top, like the open frame on the real robot
  const mastBars: THREE.BufferGeometry[] = [
    link(V(-0.11, by - 0.05, -0.08), V(-0.08, by + 1.05, -0.08), 0.07, 0.13),
    link(V(0.11, by - 0.05, -0.08), V(0.08, by + 1.05, -0.08), 0.07, 0.13),
  ]
  for (const t of [0.08, 0.28, 0.48, 0.68, 0.88]) mastBars.push(rbox(0.2 - 0.05 * t, 0.05, 0.09, 0.02, 0, by - 0.05 + 1.1 * t, -0.08))
  arms.blocks.push(rbox(0.56, 0.13, 0.46, 0.05, 0, by - 0.09, -0.08), rbox(0.3, 0.3, 0.26, 0.07, 0, by + 1.18, -0.08))

  const gl = gripper(lW, lW.clone().sub(lE), 0.1)
  const rd = rW.clone().sub(rE).normalize()
  const gr = gripper(rW, rW.clone().sub(rE), 0.19) // opened a little wider, around the can

  // the camera, with a face
  const camY = by + 1.42
  const camera = rbox(0.95, 0.3, 0.24, 0.1, 0, camY, -0.04)
  const lens = new THREE.CylinderGeometry(0.1, 0.1, 0.03, 28)
  lens.rotateX(Math.PI / 2)
  lens.translate(0, camY, 0.09)
  const shine = ball(0.03, 0.035, camY + 0.035, 0.115)
  const cheeks = merge([ball(0.065, -0.33, camY - 0.03, 0.085, 1, 0.65, 0.4), ball(0.065, 0.33, camY - 0.03, 0.085, 1, 0.65, 0.4)])

  // A soda can with some real detail: a printed label with a white wave and script lettering (a "cola" design of
  // my own, not a real brand's logo), a tapered neck, silver lid with a rim and pull tab, and a rounded silver base.
  const canTexture = () => {
    const c = document.createElement('canvas')
    c.width = 1024
    c.height = 352
    const g = c.getContext('2d')!
    g.fillStyle = '#e8281f'
    g.fillRect(0, 0, 1024, 352)
    g.fillStyle = 'rgba(255,255,255,0.08)'
    g.fillRect(0, 0, 1024, 26)
    g.fillRect(0, 326, 1024, 26)
    for (const cx of [256, 768]) {
      g.fillStyle = '#ffffff'
      g.beginPath()
      g.moveTo(cx - 235, 248)
      g.bezierCurveTo(cx - 120, 200, cx + 20, 300, cx + 235, 226)
      g.lineTo(cx + 235, 262)
      g.bezierCurveTo(cx + 20, 336, cx - 120, 236, cx - 235, 286)
      g.closePath()
      g.fill()
      g.save()
      g.translate(cx, 150)
      g.rotate(-0.07)
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.font = 'italic 700 132px "Segoe Script","Brush Script MT","Snell Roundhand",cursive'
      g.fillStyle = 'rgba(120,0,0,0.35)'
      g.fillText('cola', 5, 6)
      g.fillStyle = '#ffffff'
      g.fillText('cola', 0, 0)
      g.restore()
    }
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    t.anisotropy = 4
    return t
  }
  const canAt = (cx: number, cy: number, cz: number) => {
    const H = 0.3 // height of the printed body
    const yb = cy - 0.2 // the can's bottom edge
    const at = (g: THREE.BufferGeometry, y: number) => g.translate(cx, yb + y, cz)
    const body = new THREE.CylinderGeometry(0.14, 0.14, H, 48, 1, true)
    at(body, 0.03 + H / 2)
    const neck = new THREE.CylinderGeometry(0.105, 0.14, 0.06, 48, 1, true)
    at(neck, 0.03 + H + 0.03)
    const base = new THREE.CylinderGeometry(0.14, 0.112, 0.035, 48)
    at(base, 0.0175)
    const rim = new THREE.TorusGeometry(0.105, 0.013, 10, 48)
    rim.rotateX(Math.PI / 2)
    at(rim, 0.03 + H + 0.06)
    const lid = new THREE.CylinderGeometry(0.097, 0.097, 0.014, 40)
    at(lid, 0.03 + H + 0.052)
    const tabRing = new THREE.TorusGeometry(0.022, 0.007, 8, 20)
    tabRing.rotateX(Math.PI / 2)
    tabRing.translate(cx + 0.045, yb + 0.03 + H + 0.066, cz)
    const tab = rbox(0.085, 0.01, 0.045, 0.012, cx + 0.015, yb + 0.03 + H + 0.063, cz)
    return { body, silver: merge([neck, base, rim, lid, tabRing, tab]) }
  }
  const redCan = canAt(rW.x + rd.x * 0.5, rW.y + rd.y * 0.5, rW.z + rd.z * 0.5)

  // Plastic cups standing on the tray: hollow and a little flared, with a rim, a drink and a straw.
  const wall = [new THREE.Vector2(0, 0.03), new THREE.Vector2(0.115, 0.03), new THREE.Vector2(0.178, 0.45), new THREE.Vector2(0.2, 0.46), new THREE.Vector2(0.128, 0), new THREE.Vector2(0, 0)]
  const cupAt = (cx: number, cz: number) => {
    const cy = TOP + 0.04
    const body = new THREE.LatheGeometry(wall, 40)
    body.translate(cx, cy, cz)
    const rim = new THREE.TorusGeometry(0.192, 0.02, 12, 40)
    rim.rotateX(Math.PI / 2)
    rim.translate(cx, cy + 0.46, cz)
    return {
      body,
      rim,
      drink: cylinder(0.168, 0.12, 0.3, cx, cy + 0.18, cz),
      straw: limb(V(cx + 0.04, cy + 0.08, cz), V(cx + 0.12, cy + 0.7, cz - 0.02), 0.022),
    }
  }
  const greenCup = cupAt(-0.76, 0.38)

  // the googly-eyed buddy sits at the front of the tray, clear of the rim
  const buddy = rbox(0.42, 0.2, 0.28, 0.07, 0.05, TOP + 0.15, 0.3)
  const eyes = merge([ball(0.105, -0.06, TOP + 0.37, 0.34), ball(0.105, 0.16, TOP + 0.37, 0.34)])
  const pupils = merge([ball(0.05, -0.055, TOP + 0.37, 0.44), ball(0.05, 0.165, TOP + 0.37, 0.44)])

  // the arms, mast and camera are nudged back a little to leave room for the buddy and the cup in front
  const back = (g: THREE.BufferGeometry) => g.translate(0, 0, -0.1)

  const parts: Part[] = [
    { geo: merge([...trays, ...posts]), color: '#4aa8ff', roughness: 0.35, clearcoat: 0.9, points: 0 },
    { geo: merge(tyres), color: '#26272b', roughness: 0.7, points: 0 },
    { geo: merge(hubs), color: '#a3a9b2', roughness: 0.35, clearcoat: 0.6, points: 0 },
    { geo: merge(caps), color: '#6b717a', roughness: 0.4, points: 0 },
    { geo: merge(brackets), color: '#6b717a', roughness: 0.45, clearcoat: 0.4, points: 0 },
    { geo: back(bases), color: '#24262c', roughness: 0.5, clearcoat: 0.3, points: 0 },
    { geo: back(merge([...arms.links, ...mastBars])), color: '#3b3f47', roughness: 0.45, clearcoat: 0.5, points: 0 },
    { geo: back(merge(arms.blocks)), color: '#1f2126', roughness: 0.5, clearcoat: 0.4, points: 0 },
    { geo: back(merge(arms.horns)), color: '#c8ccd3', roughness: 0.3, clearcoat: 0.8, points: 0 },
    { geo: back(merge(arms.screws)), color: '#14151a', roughness: 0.4, points: 0 },
    { geo: back(merge([gl.black, gr.black])), color: '#1b1c21', roughness: 0.4, clearcoat: 0.5, points: 0 },
    { geo: back(merge(arms.red)), color: '#ff4d4d', roughness: 0.5, points: 0 },
    { geo: back(merge(arms.white)), color: '#f3f3f3', roughness: 0.5, points: 0 },
    { geo: back(merge([gl.pads, gr.pads])), color: '#ece7de', roughness: 0.6, points: 0 },
    { geo: back(merge([gl.lens, gr.lens])), color: '#2a3bff', roughness: 0.2, clearcoat: 1, emissive: '#2a3bff', emissiveIntensity: 0.5, points: 0 },
    { geo: back(camera), color: '#f1f3f7', roughness: 0.3, clearcoat: 0.9, points: 0 },
    { geo: back(lens), color: '#15161a', roughness: 0.2, clearcoat: 1, points: 0 },
    { geo: back(shine), color: '#ffffff', roughness: 0.1, emissive: '#ffffff', emissiveIntensity: 0.6, points: 0 },
    { geo: back(cheeks), color: '#ff8fb1', roughness: 0.5, points: 0 },
    { geo: back(redCan.body), color: '#ffffff', map: canTexture(), roughness: 0.3, clearcoat: 0.9, points: 0 },
    { geo: back(redCan.silver), color: '#d9dde3', roughness: 0.25, clearcoat: 0.8, points: 0 },
    { geo: greenCup.body, color: '#e6f6ff', roughness: 0.1, clearcoat: 1, opacity: 0.35, doubleSide: true, points: 0 },
    { geo: greenCup.rim, color: '#ffffff', roughness: 0.3, clearcoat: 1, points: 0 },
    { geo: greenCup.drink, color: '#7bf24d', roughness: 0.15, clearcoat: 1, points: 0 },
    { geo: greenCup.straw, color: '#ff8fb1', roughness: 0.3, clearcoat: 1, points: 0 },
    { geo: buddy, color: '#ffc83d', roughness: 0.4, clearcoat: 0.6, points: 0 },
    { geo: eyes, color: '#ffffff', roughness: 0.2, clearcoat: 1, points: 0 },
    { geo: pupils, color: '#15161a', roughness: 0.2, points: 0 },
  ]

  // centre the whole robot and scale it to sit inside the viewer
  const box = new THREE.Box3()
  for (const p of parts) {
    p.geo.computeBoundingBox()
    box.union(p.geo.boundingBox!)
  }
  const centre = box.getCenter(new THREE.Vector3())
  centre.x = 0 // spin around the cart's own vertical axis, not the middle of the arms' reach
  centre.z = 0
  for (const p of parts) p.geo.translate(-centre.x, -centre.y, -centre.z)
  // the true radius: the farthest any point is from the centre (tighter than the box's corner-to-corner sphere)
  let radius = 0
  for (const p of parts) {
    const pos = p.geo.attributes.position
    for (let i = 0; i < pos.count; i++) radius = Math.max(radius, Math.hypot(pos.getX(i), pos.getY(i), pos.getZ(i)))
  }
  const k = 2.15 / radius
  for (const p of parts) p.geo.scale(k, k, k)
  return parts
}

// swipes alaikum: a premium red meal-swipe card. A metal-edged slab with a printed front (guilloche security lines,
// eight-pointed-star tiling, gold foil crescent, embossed name, gold chip) and a back with a patterned stripe,
// fine print and a holographic seal. Tap the hologram on the back for a secret.
// To use the real logo instead of the drawn crescent, replace `drawLogo`.
const CARD_W = 3.4
const CARD_H = CARD_W / 1.586
const CARD_R = 0.2
const CARD_FONT = 'Manrope, system-ui, -apple-system, "Segoe UI", sans-serif'
const SCRIPT_FONT = '"Segoe Script", "Snell Roundhand", "Brush Script MT", "Apple Chancery", cursive'
const TW = 2400
const TH = Math.round(TW / 1.586)
const TEX = 1 // the card's textures are drawn at this many pixels per unit (2400 across), plenty at the size it's shown

// How recently the visitor touched the card; the camera rig waits before it sways back to the front.
export const cardPoke = { at: -1e9 }

const SEALS = ['share a meal', 'free meal*', '*with a friend', 'jazak allah khair', 'go eat']

function roundedRect(w: number, h: number, r: number) {
  const s = new THREE.Shape()
  const x = -w / 2
  const y = -h / 2
  s.moveTo(x + r, y)
  s.lineTo(x + w - r, y)
  s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false)
  s.lineTo(x + w, y + h - r)
  s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false)
  s.lineTo(x + r, y + h)
  s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false)
  s.lineTo(x, y + r)
  s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false)
  return s
}

// a flat rounded plate whose UVs span it exactly once, so a canvas texture fits edge to edge
function plate(w: number, h: number, r: number, z: number, flip = false) {
  const g = new THREE.ShapeGeometry(roundedRect(w, h, r), 32)
  const pos = g.attributes.position
  const uv = new Float32Array(pos.count * 2)
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = (pos.getX(i) + w / 2) / w
    uv[i * 2 + 1] = (pos.getY(i) + h / 2) / h
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  if (flip) g.rotateY(Math.PI)
  g.translate(0, 0, z)
  return g
}

// a texture drawn on a canvas; it is drawn once now, again when the web fonts arrive, and on demand via `redraw`
function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, scale = 1) {
  const c = document.createElement('canvas')
  c.width = Math.round(w * scale)
  c.height = Math.round(h * scale)
  const g = c.getContext('2d')!
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  const redraw = () => {
    g.setTransform(scale, 0, 0, scale, 0, 0)
    g.globalAlpha = 1
    g.globalCompositeOperation = 'source-over'
    g.clearRect(0, 0, w, h)
    draw(g)
    t.needsUpdate = true
  }
  redraw()
  // only draw a second time if the fonts weren't loaded yet and the first draw used a fallback
  if (document.fonts && document.fonts.status !== 'loaded') void document.fonts.ready.then(redraw)
  return { t, redraw }
}

function gold(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number) {
  const gr = g.createLinearGradient(x0, y0, x1, y1)
  gr.addColorStop(0, '#fff1bd')
  gr.addColorStop(0.35, '#f2c862')
  gr.addColorStop(0.65, '#c68c28')
  gr.addColorStop(1, '#f9de92')
  return gr
}

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath()
  g.moveTo(x + r, y)
  g.arcTo(x + w, y, x + w, y + h, r)
  g.arcTo(x + w, y + h, x, y + h, r)
  g.arcTo(x, y + h, x, y, r)
  g.arcTo(x, y, x + w, y, r)
  g.closePath()
}

// a crescent moon centred on (cx, cy), in white-gold foil or a flat colour
function drawLogo(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, fill: string | 'foil', shadow = true) {
  const k = g.getTransform().a // how many pixels per unit this canvas is drawn at
  const m = document.createElement('canvas')
  const L = Math.ceil(r * 3)
  m.width = m.height = Math.ceil(L * k)
  const c = m.getContext('2d')!
  c.scale(m.width / L, m.width / L)
  const o = L / 2
  if (fill === 'foil') {
    const gr = c.createLinearGradient(o - r, o - r, o + r, o + r)
    gr.addColorStop(0, '#ffffff')
    gr.addColorStop(0.5, '#fff0c8')
    gr.addColorStop(1, '#ffd98a')
    c.fillStyle = gr
  } else c.fillStyle = fill
  c.beginPath()
  c.arc(o, o, r, 0, Math.PI * 2)
  c.fill()
  c.globalCompositeOperation = 'destination-out'
  c.beginPath()
  c.arc(o + r * 0.48, o - r * 0.16, r * 0.82, 0, Math.PI * 2)
  c.fill()
  g.save()
  if (shadow) {
    g.shadowColor = 'rgba(70,0,10,0.5)'
    g.shadowBlur = r * 0.4 * k
    g.shadowOffsetY = r * 0.1 * k
  }
  g.drawImage(m, cx - o, cy - o, L, L)
  g.restore()
}

// eight-pointed stars, the kind found in Islamic geometric tiling, fading in from one corner. Drawn straight onto the
// canvas with a fading stroke, within `rows` (a range of y) when given, so a big canvas isn't copied or filled for nothing.
function drawPattern(g: CanvasRenderingContext2D, w: number, h: number, rgb: string, alpha: number, from: [number, number], to: [number, number], step = 300, rows?: [number, number]) {
  const fade = g.createLinearGradient(from[0] * w, from[1] * h, to[0] * w, to[1] * h)
  fade.addColorStop(0, `rgba(${rgb},0)`)
  fade.addColorStop(1, `rgba(${rgb},${alpha})`)
  g.save()
  g.strokeStyle = fade
  g.lineWidth = Math.max(2, (4 * step) / 300)
  const a = step * 0.373
  const y0 = rows ? rows[0] - step : -step
  const y1 = rows ? rows[1] + step : h + step
  for (let gy = Math.floor(y0 / (step * 0.5)); gy * step * 0.5 < y1; gy++) {
    for (let gx = -1; gx * step < w + step; gx++) {
      const cx = gx * step + (gy % 2 ? step / 2 : 0)
      const cy = gy * step * 0.5 + step / 2
      g.beginPath()
      g.rect(cx - a, cy - a, a * 2, a * 2)
      // the same square turned a quarter-eighth round, drawn as a path so nothing needs saving and restoring
      const d = a * Math.SQRT2
      g.moveTo(cx, cy - d)
      g.lineTo(cx + d, cy)
      g.lineTo(cx, cy + d)
      g.lineTo(cx - d, cy)
      g.closePath()
      g.moveTo(cx + a * 0.52, cy)
      g.arc(cx, cy, a * 0.52, 0, Math.PI * 2)
      g.stroke()
    }
  }
  g.restore()
}

function drawWaves(g: CanvasRenderingContext2D, x: number, y: number, style: string | CanvasGradient) {
  g.save()
  g.strokeStyle = style
  g.lineWidth = 14
  g.lineCap = 'round'
  for (let i = 1; i <= 4; i++) {
    g.beginPath()
    g.arc(x, y, 38 * i, -0.62, 0.62)
    g.stroke()
  }
  g.restore()
}

// the front, in colour (`bump` false) or as the height map that makes the print feel embossed (`bump` true)
function drawFront(g: CanvasRenderingContext2D, bump: boolean) {
  const W = TW
  const H = TH
  if (bump) {
    g.fillStyle = '#707070'
    g.fillRect(0, 0, W, H)
    drawPattern(g, W, H, '255,255,255', 0.45, [0.1, 0.9], [0.9, 0.1])
  } else {
    const bg = g.createLinearGradient(0, 0, W, H)
    bg.addColorStop(0, '#d8222f')
    bg.addColorStop(0.45, '#a80c22')
    bg.addColorStop(1, '#5a0214')
    g.fillStyle = bg
    g.fillRect(0, 0, W, H)
    drawPattern(g, W, H, '255,214,190', 0.15, [0.05, 0.95], [0.95, 0.05])
    const glow = g.createRadialGradient(W * 0.18, H * 0.1, 0, W * 0.18, H * 0.1, W * 0.8)
    glow.addColorStop(0, 'rgba(255,170,150,0.3)')
    glow.addColorStop(1, 'rgba(255,205,190,0)')
    g.fillStyle = glow
    g.fillRect(0, 0, W, H)
    const vig = g.createRadialGradient(W / 2, H / 2, H * 0.4, W / 2, H / 2, W * 0.78)
    vig.addColorStop(0, 'rgba(50,0,10,0)')
    vig.addColorStop(1, 'rgba(50,0,10,0.45)')
    g.fillStyle = vig
    g.fillRect(0, 0, W, H)
  }

  // gold hairline frame
  g.save()
  g.lineWidth = bump ? 10 : 4
  g.strokeStyle = bump ? '#ffffff' : gold(g, 0, 0, W, H)
  g.globalAlpha = bump ? 1 : 0.8
  rr(g, 56, 56, W - 112, H - 112, 120)
  g.stroke()
  g.restore()

  drawLogo(g, W * 0.145, H * 0.205, H * 0.125, bump ? '#ffffff' : 'foil', !bump)
  drawWaves(g, W * 0.9 - 50, H * 0.2, '#ffffff')

  g.textBaseline = 'alphabetic'
  // the tagline
  g.font = `500 ${Math.round(H * 0.052)}px ${CARD_FONT}`
  g.fillStyle = bump ? '#bbbbbb' : 'rgba(255,255,255,0.78)'
  g.fillText('a meal, shared.', W * 0.072, H * 0.738)
  // the name
  g.font = `700 ${Math.round(H * 0.135)}px ${CARD_FONT}`
  if (!bump) {
    g.shadowColor = 'rgba(60,0,10,0.45)'
    g.shadowBlur = 18 * g.getTransform().a
    g.shadowOffsetY = 6 * g.getTransform().a
  }
  g.fillStyle = '#ffffff'
  g.fillText('swipes alaikum', W * 0.068, H * 0.865)
  g.shadowColor = 'transparent'
  if (!bump) {
    const sheen = g.createLinearGradient(W * 0.3, 0, W * 0.7, H)
    sheen.addColorStop(0.38, 'rgba(255,255,255,0)')
    sheen.addColorStop(0.5, 'rgba(255,255,255,0.09)')
    sheen.addColorStop(0.62, 'rgba(255,255,255,0)')
    g.fillStyle = sheen
    g.fillRect(0, 0, W, H)
  }
}

// the back; `state` holds which easter-egg messages are showing
function drawBack(g: CanvasRenderingContext2D) {
  const W = TW
  const H = TH
  // the same red, glow, vignette and sheen as the front, so both sides read as one lit object
  const bg = g.createLinearGradient(0, 0, W, H)
  bg.addColorStop(0, '#d8222f')
  bg.addColorStop(0.45, '#a80c22')
  bg.addColorStop(1, '#5a0214')
  g.fillStyle = bg
  g.fillRect(0, 0, W, H)
  drawPattern(g, W, H, '255,214,190', 0.15, [0.05, 0.95], [0.95, 0.05])
  const glow = g.createRadialGradient(W * 0.18, H * 0.1, 0, W * 0.18, H * 0.1, W * 0.8)
  glow.addColorStop(0, 'rgba(255,170,150,0.3)')
  glow.addColorStop(1, 'rgba(255,170,150,0)')
  g.fillStyle = glow
  g.fillRect(0, 0, W, H)
  const vig = g.createRadialGradient(W / 2, H / 2, H * 0.4, W / 2, H / 2, W * 0.78)
  vig.addColorStop(0, 'rgba(50,0,10,0)')
  vig.addColorStop(1, 'rgba(50,0,10,0.45)')
  g.fillStyle = vig
  g.fillRect(0, 0, W, H)

  g.save()
  g.lineWidth = 4
  g.strokeStyle = gold(g, 0, 0, W, H)
  g.globalAlpha = 0.8
  rr(g, 56, 56, W - 112, H - 112, 120)
  g.stroke()
  g.restore()

  // magnetic stripe: glossy black with a soft highlight, fine grain and thin gold edges
  const sy = H * 0.13
  const sh = H * 0.17
  g.save()
  g.shadowColor = 'rgba(30,0,8,0.55)'
  g.shadowBlur = 36 * g.getTransform().a
  g.shadowOffsetY = 12 * g.getTransform().a
  const stripe = g.createLinearGradient(0, sy, 0, sy + sh)
  stripe.addColorStop(0, '#2a1519')
  stripe.addColorStop(0.18, '#120709')
  stripe.addColorStop(0.55, '#040203')
  stripe.addColorStop(1, '#170b0e')
  g.fillStyle = stripe
  g.fillRect(0, sy, W, sh)
  g.restore()
  g.save()
  g.beginPath()
  g.rect(0, sy, W, sh)
  g.clip()
  const gloss = g.createLinearGradient(0, sy, W, sy)
  gloss.addColorStop(0, 'rgba(255,255,255,0)')
  gloss.addColorStop(0.3, 'rgba(255,255,255,0.10)')
  gloss.addColorStop(0.5, 'rgba(255,255,255,0.02)')
  gloss.addColorStop(0.75, 'rgba(255,255,255,0.08)')
  gloss.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = gloss
  g.fillRect(0, sy, W, sh * 0.38)
  g.fillStyle = 'rgba(255,255,255,0.035)'
  for (let y = sy + 8; y < sy + sh; y += 7) g.fillRect(0, y, W, 1.5)
  // the card's own star lattice again, finer and lighter, across the stripe
  drawPattern(g, W, H, '255,225,190', 0.08, [0, -1], [0, -0.9], 120, [H * 0.13, H * 0.3])
  g.restore()
  g.fillStyle = gold(g, 0, 0, W, 0)
  g.globalAlpha = 0.7
  g.fillRect(0, sy - 2, W, 3)
  g.fillRect(0, sy + sh - 1, W, 3)
  g.globalAlpha = 1

  // fine print
  g.fillStyle = gold(g, 0, 0, W * 0.6, 0)
  g.font = `600 ${Math.round(H * 0.04)}px ${CARD_FONT}`
  g.fillText('share a swipe. feed a student.', W * 0.07, H * 0.7)
  g.fillStyle = 'rgba(255,255,255,0.55)'
  g.font = `500 ${Math.round(H * 0.026)}px ${CARD_FONT}`
  const fine = ['valid at every table. void where hunger exists.', 'no expiry. no minimum. no questions asked.', 'this is not a real card. it is a real meal.']
  fine.forEach((l, i) => g.fillText(l, W * 0.07, H * (0.765 + i * 0.045)))
}

// the holographic seal; its message changes each time it's tapped
function drawSeal(g: CanvasRenderingContext2D, state: { seal: number }) {
  const w = 700
  const h = 500
  const bg = g.createLinearGradient(0, 0, w, h)
  bg.addColorStop(0, '#ff9ad5')
  bg.addColorStop(0.25, '#ffe27a')
  bg.addColorStop(0.5, '#7dffcf')
  bg.addColorStop(0.75, '#7aa8ff')
  bg.addColorStop(1, '#e08aff')
  g.fillStyle = bg
  g.fillRect(0, 0, w, h)
  g.strokeStyle = 'rgba(255,255,255,0.35)'
  g.lineWidth = 3
  for (let x = -h; x < w; x += 16) {
    g.beginPath()
    g.moveTo(x, h)
    g.lineTo(x + h, 0)
    g.stroke()
  }
  g.strokeStyle = 'rgba(255,255,255,0.75)'
  g.lineWidth = 5
  for (const a of [150, 215]) {
    g.strokeRect(w / 2 - a / 2, h * 0.4 - a / 2, a, a)
    g.save()
    g.translate(w / 2, h * 0.4)
    g.rotate(Math.PI / 4)
    g.strokeRect(-a / 2, -a / 2, a, a)
    g.restore()
  }
  drawLogo(g, w / 2, h * 0.4, 62, '#ffffff', false)
  g.fillStyle = 'rgba(40,10,60,0.85)'
  g.font = `700 52px ${CARD_FONT}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(SEALS[state.seal % SEALS.length], w / 2, h * 0.84)
  g.textAlign = 'left'
}

function buildCard(): Part[] {
  const T = 0.07 // slab thickness
  const bevel = 0.016
  const face = T / 2 + bevel + 0.0015

  const slab = new THREE.ExtrudeGeometry(roundedRect(CARD_W, CARD_H, CARD_R), {
    depth: T,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 5,
    curveSegments: 32,
  })
  slab.translate(0, 0, -T / 2)

  const front = canvasTexture(TW, TH, (g) => drawFront(g, false), TEX)
  const bump = canvasTexture(TW, TH, (g) => drawFront(g, true), 0.5) // a height map doesn't need the detail
  bump.t.colorSpace = THREE.NoColorSpace
  const back = canvasTexture(TW, TH, (g) => drawBack(g), TEX)
  const sealState = { seal: 0 }
  const seal = canvasTexture(700, 500, (g) => drawSeal(g, sealState), 1.5)

  // the gold chip: a raised plate with etched contacts
  const chipW = 0.56
  const chipH = 0.44
  const chipX = -CARD_W / 2 + 0.3 + chipW / 2
  const chipY = 0.02
  const chip = canvasTexture(560, 440, (g) => {
    const gr = g.createLinearGradient(0, 0, 560, 440)
    gr.addColorStop(0, '#fff0b0')
    gr.addColorStop(0.4, '#e9b650')
    gr.addColorStop(0.7, '#c58a2a')
    gr.addColorStop(1, '#f3d27a')
    g.fillStyle = gr
    g.fillRect(0, 0, 560, 440)
    g.strokeStyle = 'rgba(100,60,8,0.7)'
    g.lineWidth = 7
    g.beginPath()
    g.moveTo(0, 150)
    g.lineTo(190, 150)
    g.lineTo(190, 290)
    g.lineTo(0, 290)
    g.moveTo(560, 150)
    g.lineTo(370, 150)
    g.lineTo(370, 290)
    g.lineTo(560, 290)
    g.moveTo(280, 0)
    g.lineTo(280, 150)
    g.moveTo(280, 290)
    g.lineTo(280, 440)
    g.moveTo(190, 220)
    g.lineTo(370, 220)
    g.stroke()
    g.strokeRect(190, 150, 180, 140)
    g.strokeStyle = 'rgba(255,255,255,0.35)'
    g.lineWidth = 3
    rr(g, 10, 10, 540, 420, 110)
    g.stroke()
  }, 1.5)
  const chipBase = new THREE.ExtrudeGeometry(roundedRect(chipW, chipH, 0.11), { depth: 0.005, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 3, curveSegments: 24 })
  chipBase.translate(chipX, chipY, face)
  const chipFace = plate(chipW - 0.02, chipH - 0.02, 0.1, face + 0.0115)
  chipFace.translate(chipX, chipY, 0)

  // the holographic seal sits on the back, at the lower right as seen from behind
  const sealGeo = plate(0.72, 0.52, 0.12, -(face + 0.004), true)
  sealGeo.translate(-CARD_W * 0.3, -CARD_H * 0.28, 0)

  const parts: Part[] = [
    { geo: slab, color: '#8a0c1c', roughness: 0.25, metalness: 0.8, clearcoat: 1, points: 0 },
    { geo: plate(CARD_W, CARD_H, CARD_R, face), color: '#ffffff', map: front.t, bumpMap: bump.t, bumpScale: 2.2, roughness: 0.45, clearcoat: 1, clearcoatRoughness: 0.38, envMapIntensity: 0.55, points: 0 },
    {
      geo: plate(CARD_W, CARD_H, CARD_R, -face, true),
      color: '#ffffff',
      map: back.t,
      roughness: 0.45,
      clearcoat: 1,
      clearcoatRoughness: 0.38,
      envMapIntensity: 0.55,
      points: 0,
    },
    { geo: chipBase, color: '#d9a43c', roughness: 0.28, metalness: 1, clearcoat: 0.6, points: 0 },
    { geo: chipFace, color: '#ffffff', map: chip.t, roughness: 0.22, metalness: 0.9, clearcoat: 1, points: 0 },
    {
      geo: sealGeo,
      color: '#ffffff',
      map: seal.t,
      roughness: 0.16,
      metalness: 0.65,
      clearcoat: 1,
      iridescence: 1,
      iridescenceIOR: 1.9,
      iridescenceThicknessRange: [220, 720],
      envMapIntensity: 1.3,
      points: 0,
      onClick: () => {
        sealState.seal++
        seal.redraw()
      },
    },
  ]

  // centre and scale to sit inside the viewer, like the other objects
  let radius = 0
  for (const p of parts) {
    const pos = p.geo.attributes.position
    for (let i = 0; i < pos.count; i++) radius = Math.max(radius, Math.hypot(pos.getX(i), pos.getY(i), pos.getZ(i)))
  }
  const k = 2.1 / radius
  for (const p of parts) p.geo.scale(k, k, k)
  return parts
}

// What the chrome reflects. A plain bright room makes chrome look like pale glass, so this is a dark studio with a bright
// overhead and one tall strip light for each face: chrome only looks like chrome with contrast to reflect.
function chromeEnvironment() {
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = 512
  const g = c.getContext('2d')!
  const sky = g.createLinearGradient(0, 0, 0, 512)
  sky.addColorStop(0, '#e9ecf3')
  sky.addColorStop(0.3, '#8d93a2')
  sky.addColorStop(0.5, '#70747f')
  sky.addColorStop(0.62, '#3d4049')
  sky.addColorStop(1, '#585b66')
  g.fillStyle = sky
  g.fillRect(0, 0, 1024, 512)
  const box = (u0: number, u1: number, v0: number, v1: number, color: string) => {
    g.fillStyle = color
    g.fillRect(u0 * 1024, v0 * 512, (u1 - u0) * 1024, (v1 - v0) * 512)
  }
  // one tall strip light for each face of the block, so only one band of light crosses a face at a time
  for (const u of [0.25, 0.75]) box(u - 0.02, u + 0.02, 0.15, 0.95, '#ffffff')
  box(0.05, 0.45, 0.04, 0.12, '#ffffff')
  box(0.55, 0.95, 0.04, 0.12, '#ffffff')
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  const scene = new THREE.Scene()
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(20, 48, 24), new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide })))
  return { scene, dispose: () => tex.dispose() }
}

// Points around a path, going anticlockwise, without repeating the first at the end.
function loop(path: THREE.Path, n = 96) {
  const pts = path.getSpacedPoints(n)
  pts.pop()
  if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse()
  return pts
}

// A wall standing on a closed outline between two heights, with its flat faces turned toward the outside of the outline
// (or toward the inside when `inward`).
function wall(pts: THREE.Vector2[], z0: number, z1: number, inward = false) {
  const pos: number[] = []
  const nor: number[] = []
  const col: number[] = []
  const sign = inward ? -1 : 1
  const high = Math.max(z0, z1)
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]
    const q = pts[(i + 1) % pts.length]
    const dx = q.x - p.x
    const dy = q.y - p.y
    const len = Math.hypot(dx, dy) || 1
    const nx = (dy / len) * sign
    const ny = (-dx / len) * sign
    for (const [x, y, z] of [[p.x, p.y, z0], [q.x, q.y, z0], [q.x, q.y, z1], [p.x, p.y, z0], [q.x, q.y, z1], [p.x, p.y, z1]]) {
      pos.push(x, y, z)
      nor.push(nx, ny, 0)
      const shade = z === high ? 1 : 0.5 // darker toward the bottom of the cut, like light not reaching it
      col.push(shade, shade, shade)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  return g
}

// The side of the block as one piece: the outline swept through a rounded profile, so the edge curves smoothly from the
// front face, down the side and round onto the back face with no seams.
function sideBand(outline: THREE.Vector2[], T: number, b: number, seg = 8) {
  const prof: { d: number; z: number; nd: number; nz: number }[] = []
  for (let j = 0; j <= seg; j++) {
    const th = (j / seg) * (Math.PI / 2)
    prof.push({ d: -b + b * Math.sin(th), z: T / 2 - b + b * Math.cos(th), nd: Math.sin(th), nz: Math.cos(th) })
  }
  for (let j = seg; j >= 0; j--) {
    const th = (j / seg) * (Math.PI / 2)
    prof.push({ d: -b + b * Math.sin(th), z: -(T / 2 - b + b * Math.cos(th)), nd: Math.sin(th), nz: -Math.cos(th) })
  }
  const N = outline.length
  const M = prof.length
  const pos: number[] = []
  const nor: number[] = []
  for (let i = 0; i < N; i++) {
    const a = outline[(i + N - 1) % N]
    const c = outline[(i + 1) % N]
    let nx = c.y - a.y
    let ny = -(c.x - a.x)
    const len = Math.hypot(nx, ny) || 1
    nx /= len
    ny /= len
    for (const q of prof) {
      pos.push(outline[i].x + nx * q.d, outline[i].y + ny * q.d, q.z)
      nor.push(nx * q.nd, ny * q.nd, q.nz)
    }
  }
  const idx: number[] = []
  for (let i = 0; i < N; i++) {
    const i2 = (i + 1) % N
    for (let j = 0; j < M - 1; j++) {
      const a = i * M + j
      const b2 = i * M + j + 1
      const c = i2 * M + j + 1
      const d = i2 * M + j
      idx.push(a, b2, c, a, c, d)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  g.setIndex(idx)
  return g
}

// instaQR: a solid block of polished chrome with its designs cut into it. One side is the extension's
// logo, cut a little way into the chrome. The other side has a working QR code to the extension's
// Chrome Web Store page cut just as slightly into it, its dark squares a slightly darker silver.
function buildQr(): Part[] {
  const S = 2.5
  const R = S * 0.2
  const T = 0.5 // how thick the block is
  const b = 0.06 // how rounded its edges are
  const depth = 0.05 // how deep the engraving goes
  const top = T / 2
  const floor = top - depth
  const flat = (g: THREE.BufferGeometry) => (g.index ? g.toNonIndexed() : g)
  const merge = (gs: THREE.BufferGeometry[]) => mergeGeometries(gs.map(flat))!

  // a rounded rectangle drawn onto a path, centred on (cx, cy)
  const rrect = <P extends THREE.Path>(path: P, cx: number, cy: number, w: number, h: number, r: number): P => {
    const x = cx - w / 2
    const y = cy - h / 2
    path.moveTo(x + r, y)
    path.lineTo(x + w - r, y)
    path.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false)
    path.lineTo(x + w, y + h - r)
    path.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false)
    path.lineTo(x + r, y + h)
    path.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false)
    path.lineTo(x, y + r)
    path.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false)
    return path
  }
  // a flat shape lying at height z, with its texture coordinates spread over the whole block face
  const sheet = (shapes: THREE.Shape | THREE.Shape[], z: number) => {
    const g = new THREE.ShapeGeometry(shapes, 24)
    const pos = g.attributes.position
    const uv = new Float32Array(pos.count * 2)
    for (let i = 0; i < pos.count; i++) {
      uv[i * 2] = pos.getX(i) / S + 0.5
      uv[i * 2 + 1] = pos.getY(i) / S + 0.5
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    g.translate(0, 0, z)
    return g
  }
  const toBack = (g: THREE.BufferGeometry) => g.rotateY(Math.PI)

  // one piece: the sides
  const side = sideBand(loop(roundedRect(S, S, R), 160), T, b)
  const faceW = S - 2 * b
  const faceR = R - b

  // front: the logo's shapes, in the logo's own 1024 x 1024 layout
  const X = (px: number) => (px / 1024 - 0.5) * S
  const Y = (py: number) => (0.5 - py / 1024) * S
  const u = S / 1024
  const logoRect = <P extends THREE.Path>(path: P, x0: number, y0: number, x1: number, y1: number, r: number): P =>
    rrect(path, X((x0 + x1) / 2), Y((y0 + y1) / 2), (x1 - x0) * u, (y1 - y0) * u, r * u)
  const main = roundedRect(faceW, faceW, faceR)
  const islands: THREE.Shape[] = []
  const floors: THREE.Shape[] = []
  const walls: THREE.BufferGeometry[] = []
  for (const [ox, oy] of [[157, 157], [556, 157], [157, 556]]) {
    const outer = () => logoRect(new THREE.Path(), ox, oy, ox + 311, oy + 311, 90)
    const inner = () => logoRect(new THREE.Path(), ox + 71, oy + 71, ox + 240, oy + 240, 30)
    const centre = () => logoRect(new THREE.Path(), ox + 123, oy + 123, ox + 187, oy + 187, 16)
    main.holes.push(outer())
    const island = logoRect(new THREE.Shape(), ox + 71, oy + 71, ox + 240, oy + 240, 30)
    island.holes.push(centre())
    islands.push(island)
    const ringFloor = logoRect(new THREE.Shape(), ox, oy, ox + 311, oy + 311, 90)
    ringFloor.holes.push(inner())
    floors.push(ringFloor, logoRect(new THREE.Shape(), ox + 123, oy + 123, ox + 187, oy + 187, 16))
    walls.push(wall(loop(outer()), floor, top, true), wall(loop(inner()), floor, top), wall(loop(centre()), floor, top, true))
  }
  for (const [ox, oy] of [[608, 608], [736, 736]]) {
    main.holes.push(logoRect(new THREE.Path(), ox, oy, ox + 96, oy + 96, 22))
    floors.push(logoRect(new THREE.Shape(), ox, oy, ox + 96, oy + 96, 22))
    walls.push(wall(loop(logoRect(new THREE.Path(), ox, oy, ox + 96, oy + 96, 22)), floor, top, true))
  }
  const frontFace = sheet([main, ...islands], top)
  const frontFloor = sheet(floors, floor)
  const frontWalls = merge(walls)

  // back: a flat chrome face with the QR code's square cut very slightly into it. The code's light squares stand up to the
  // face again; the dark squares are the cut-away floor. The cut-away squares are a slightly darker silver of the same chrome.
  const rows = QR_ROWS
  const n = rows.length
  const m = (S * 0.66) / n
  const Q = m * n
  const pocket = () => rrect(new THREE.Path(), 0, 0, Q, Q, 0.001)
  const backShape = roundedRect(faceW, faceW, faceR)
  backShape.holes.push(pocket())
  const backFace = toBack(sheet(backShape, top))
  const backFloor = toBack(sheet(rrect(new THREE.Shape(), 0, 0, Q, Q, 0.001), floor))
  const backWalls = toBack(wall(loop(pocket(), 4), floor, top, true))
  const taken = rows.map((r) => Array.from(r, () => false))
  const light = (r: number, c: number) => r >= 0 && r < n && c >= 0 && c < n && rows[r][c] === '0' && !taken[r][c]
  const modules: THREE.BufferGeometry[] = []
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!light(r, c)) continue
      let w = 1
      while (light(r, c + w)) w++
      let h = 1
      outer: while (true) {
        for (let k = 0; k < w; k++) if (!light(r + h, c + k)) break outer
        h++
      }
      for (let i = 0; i < h; i++) for (let k = 0; k < w; k++) taken[r + i][c + k] = true
      const g = new THREE.BoxGeometry(w * m, h * m, depth)
      g.translate(-Q / 2 + (c + w / 2) * m, Q / 2 - (r + h / 2) * m, floor + depth / 2)
      // the sides shade darker toward the bottom, the same as the other cut walls
      const shades = Array.from({ length: g.attributes.position.count * 3 }, (_, i) => (g.attributes.position.getZ(Math.floor(i / 3)) > top - 0.001 ? 1 : 0.5))
      g.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3))
      modules.push(g)
    }
  }
  const backModules = toBack(merge(modules))

  // (all the same polished chrome with no colour; the cuts are just a slightly darker silver of it, lit exactly alike)
  const chrome = { color: '#f4f6fb', metalness: 1, roughness: 0.05, envMapIntensity: 1.3, doubleSide: true, points: 0 }
  // the same chrome in every way except a slightly darker silver tint, for the bottom of the cuts, so they read clearly
  const shade = { ...chrome, color: '#c9ccd2' }
  const parts: Part[] = [
    { geo: side, ...chrome },
    { geo: frontFace, ...chrome },
    { geo: frontWalls, ...chrome, vertexColors: true },
    { geo: frontFloor, ...shade },
    { geo: backFace, ...chrome },
    { geo: backWalls, ...chrome, vertexColors: true },
    { geo: backFloor, ...shade },
    { geo: backModules, ...chrome, vertexColors: true },
  ]
  let radius = 0
  for (const p of parts) {
    const pos = p.geo.attributes.position
    for (let i = 0; i < pos.count; i++) radius = Math.max(radius, Math.hypot(pos.getX(i), pos.getY(i), pos.getZ(i)))
  }
  const k = 2.1 / radius
  for (const p of parts) p.geo.scale(k, k, k)
  return parts
}

function build(shape: Shape): Part[] {
  if (shape === 'blob') {
    let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1.2, 6)
    g.deleteAttribute('normal')
    g.deleteAttribute('uv')
    g = mergeVertices(g) // share vertices so the normals come out smooth, not faceted
    const p = g.attributes.position
    const v = new THREE.Vector3()
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i)
      const k = 1 + 0.16 * Math.sin(v.x * 2.6 + 1.3) + 0.13 * Math.sin(v.y * 3.1 + 0.7) + 0.11 * Math.sin(v.z * 3.7 + 2.1)
      v.multiplyScalar(k)
      p.setXYZ(i, v.x, v.y * 0.92, v.z)
    }
    g.computeVertexNormals()
    return [{ geo: g, color: '#ff8fb1', roughness: 0.28, clearcoat: 1, points: 9000 }]
  }

  if (shape === 'robot') return buildRobot()
  if (shape === 'card') return buildCard()
  if (shape === 'qr') return buildQr()

  if (shape === 'dotbox') {
    const body = new RoundedBoxGeometry(2.2, 2.9, 0.5, 6, 0.22)
    // the perforated grid: pale discs on the front face
    const discs: THREE.BufferGeometry[] = []
    for (let cx = 0; cx < 5; cx++) {
      for (let cy = 0; cy < 6; cy++) {
        const d = new THREE.CircleGeometry(0.15, 28)
        d.translate(-0.8 + cx * 0.4, -1.0 + cy * 0.4, 0.2515)
        discs.push(d)
      }
    }
    const holes = mergeGeometries(discs)!
    // charms: a cobalt flower and a pink pill, like the toy case it's borrowed from
    const petals: THREE.BufferGeometry[] = []
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2
      const s = new THREE.SphereGeometry(0.1, 14, 14)
      s.translate(0.62 + Math.cos(a) * 0.19, -0.92 + Math.sin(a) * 0.19, 0.36)
      petals.push(s)
    }
    const core = new THREE.SphereGeometry(0.13, 16, 16)
    core.translate(0.62, -0.92, 0.38)
    petals.push(core)
    const flower = mergeGeometries(petals)!
    const pill = new THREE.CapsuleGeometry(0.1, 0.3, 8, 14)
    pill.rotateZ(-0.7)
    pill.translate(-0.55, 0.75, 0.34)
    return [
      { geo: body, color: '#5cf23a', roughness: 0.35, clearcoat: 0.8, points: 7000 },
      { geo: holes, color: '#cfe8f3', roughness: 0.5, points: 1600 },
      { geo: flower, color: '#2a3bff', roughness: 0.3, clearcoat: 1, points: 900 },
      { geo: pill, color: '#ff8fb1', roughness: 0.3, clearcoat: 1, points: 500 },
    ]
  }

  // window: a dark rounded device with one large glowing window and a thin light bar
  const body = new RoundedBoxGeometry(2.3, 2.7, 0.9, 6, 0.3)
  const win = new RoundedBoxGeometry(1.75, 1.35, 0.08, 4, 0.14)
  win.translate(0, 0.2, 0.46)
  const bar = new RoundedBoxGeometry(0.95, 0.07, 0.06, 3, 0.03)
  bar.translate(0, -0.93, 0.46)
  return [
    { geo: body, color: '#0f1a45', roughness: 0.4, clearcoat: 0.9, points: 7500, pointColor: '#2a3bff' },
    { geo: win, color: '#7cc4ff', emissive: '#4aa8ff', emissiveIntensity: 1.5, roughness: 0.2, points: 2600, pointColor: '#00aaff' },
    { geo: bar, color: '#d6f0ff', emissive: '#bfe6ff', emissiveIntensity: 1.6, points: 300, pointColor: '#00aaff' },
  ]
}

const easeOutBack = (t: number) => {
  const c1 = 1.5
  const c3 = c1 + 1
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2)
}
const easeInOut = (t: number) => t * t * (3 - 2 * t)

// The lights for whichever object is showing. They live apart from the objects so the scene always has the same lights,
// which keeps every object's shaders compiled ahead of time and ready for when it's shown.
export function ProjectLights({ shape }: { shape: Shape | null }) {
  const card = shape === 'card' || shape === 'qr'
  const glow = useRef<THREE.PointLight>(null)
  // For the card, a light drifts diagonally across its face every few seconds, so the shine travels over the whole card
  // instead of only catching one edge. It's always in the scene (switched off for the others) so the lights never change.
  useFrame(({ clock }) => {
    const l = glow.current
    if (!l) return
    if (shape !== 'card' || reduced) {
      // only the card gets the sweep; the chrome block has the reflections moving over it already
      l.intensity = 0
      return
    }
    const p = Math.min(1, (clock.elapsedTime % 5.2) / 2.4)
    const e = easeInOut(p)
    l.position.set(-2.6 + 5.2 * e, -1.7 + 3.4 * e, 1.5)
    l.intensity = p >= 1 ? 0 : 10 * Math.sin(Math.PI * p)
  })
  return (
    <>
      <ambientLight intensity={shape === 'qr' ? 0 : card ? 0.3 : 1.1} />
      <directionalLight position={[3, 4, 5]} intensity={shape === 'qr' ? 0 : card ? 1.6 : 2.4} />
      <directionalLight position={[-4, 2, -3]} intensity={shape === 'qr' ? 0 : 0.9} color="#ffd9e6" />
      <pointLight ref={glow} intensity={0} decay={2} color="#fff3ec" />
    </>
  )
}

// The object itself, as a solid. It settles into place with a small bounce when it appears. Every project's object is
// mounted ahead of time: one that isn't `active` is kept tiny for a few frames, so its shaders and textures get
// compiled and uploaded while nobody is looking, then hidden until it's needed.
export default function ProjectObject({ shape, play = true, active = true }: { shape: Shape; play?: boolean; active?: boolean }) {
  const parts = useMemo(() => build(shape), [shape])

  const mats = useMemo(
    () =>
      parts.map(
        (part) =>
          new THREE.MeshPhysicalMaterial({
            color: part.color,
            roughness: part.roughness ?? 0.4,
            clearcoat: part.clearcoat ?? 0,
            clearcoatRoughness: part.clearcoatRoughness ?? 0.15,
            emissive: part.emissive ?? '#000000',
            emissiveIntensity: part.emissiveIntensity ?? 0,
            transparent: (part.opacity ?? 1) < 1,
            opacity: part.opacity ?? 1,
            depthWrite: (part.opacity ?? 1) >= 1,
            side: part.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
            map: part.map ?? null,
            vertexColors: part.vertexColors ?? false,
            metalness: part.metalness ?? 0,
            envMapIntensity: part.envMapIntensity ?? 1,
            bumpMap: part.bumpMap ?? null,
            bumpScale: part.bumpScale ?? 1,
            iridescence: part.iridescence ?? 0,
            iridescenceIOR: part.iridescenceIOR ?? 1.3,
            iridescenceThicknessRange: part.iridescenceThicknessRange ?? [100, 400],
          }),
      ),
    [parts],
  )

  // the card is shiny metal and glass-like gloss, which needs something to reflect; the others are lit by plain lights
  const gl = useThree((s) => s.gl)
  useEffect(() => {
    if (shape !== 'card' && shape !== 'qr') return
    const pmrem = new THREE.PMREMGenerator(gl)
    const chrome = shape === 'qr' ? chromeEnvironment() : null
    const env = pmrem.fromScene(chrome ? chrome.scene : new RoomEnvironment(), chrome ? 0.02 : 0.04).texture
    mats.forEach((m) => {
      m.envMap = env
      m.needsUpdate = true
    })
    return () => {
      env.dispose()
      chrome?.dispose()
      pmrem.dispose()
    }
  }, [shape, gl, mats])

  const group = useRef<THREE.Group>(null)
  const born = useRef(-1)
  const warmFrames = useRef(0)
  useFrame(({ clock }) => {
    const g = group.current
    if (!g) return
    if (!active) {
      // not shown: tiny for a few frames so it gets prepared, then hidden
      born.current = -1
      g.scale.setScalar(0.001)
      g.visible = warmFrames.current++ < 6
      return
    }
    g.visible = true
    if (!play) {
      // waiting, invisible, to be revealed: hold the starting pose so the settle-in plays when it is shown
      born.current = -1
      g.scale.setScalar(0.8)
      g.position.y = -0.3
      return
    }
    if (born.current < 0) born.current = clock.elapsedTime
    const k = reduced ? 1 : Math.min(1, (clock.elapsedTime - born.current) / 0.95)
    g.scale.setScalar(0.8 + 0.2 * easeOutBack(k))
    g.position.y = (1 - easeInOut(k)) * -0.3
  })

  useEffect(
    () => () => {
      mats.forEach((m) => m.dispose())
      parts.forEach((p) => {
        p.geo.dispose()
        p.map?.dispose()
        p.bumpMap?.dispose()
      })
    },
    [mats, parts],
  )

  return (
    <group ref={group}>
      {parts.map((part, i) => (
        <mesh
          key={i}
          geometry={part.geo}
          material={mats[i]}
          onClick={
            active && part.onClick
              ? (e) => {
                  if (e.delta > 8 || !e.uv) return // a drag, not a tap
                  e.stopPropagation()
                  cardPoke.at = performance.now()
                  part.onClick!(e.uv)
                }
              : undefined
          }
        />
      ))}
    </group>
  )
}
