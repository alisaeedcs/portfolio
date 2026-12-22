import { useEffect, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls, PerformanceMonitor } from '@react-three/drei'
import { motion } from 'framer-motion'
import * as THREE from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { projects, type Project } from '../content/projects'
import { useStore } from '../store'
import { reduced } from '../scene/viz/common'
import ProjectObject, { ProjectLights, cardPoke } from '../scene/viz/ProjectObject'

const FADE_MS = 500 // matches the opacity transition below
const RADIUS = 2.2 // radius of a sphere around the origin that holds every object

const SWING = 0.85 // how far (radians, about 49 degrees) the front-facing robot sways each way

// The card circles in a small loop instead: it turns a little each way and tips up and down as it goes, so its corner
// traces a squashed circle. A visitor can grab it and spin it round to the back; when they let go it eases quickly
// back onto its loop, like the robot.
const CARD_TURN = 0.8 // about 46 degrees each way
const CARD_TIP = 0.2 // radians up and down
const CARD_BASE = 0.2 // resting height of the camera, as an angle above the card
const CARD_HOLD_MS = 2500

// Backs the camera off far enough that the object fits the panel at any angle. Zoom is off, so it stays fitted.
// Most objects turn all the way round on their own. With `swing`, the object stays facing the front and sways gently
// from side to side instead. A drag can spin it all the way round; when the drag ends, it eases back (the short way)
// to facing the front and carries on swaying.
function Rig({ swing, card }: { swing: boolean; card: boolean }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const size = useThree((s) => s.size)
  const controls = useRef<OrbitControlsImpl>(null)
  const dragging = useRef(false)
  const azimuth = useRef(0)
  const elevation = useRef(CARD_BASE)

  useEffect(() => {
    const vHalf = THREE.MathUtils.degToRad(camera.fov) / 2
    const hHalf = Math.atan(Math.tan(vHalf) * (size.width / size.height))
    const dist = (RADIUS * 1.12) / Math.sin(Math.min(vHalf, hHalf))
    const [dx, dy, dz] = swing ? [0, 1.3, 5] : [2.4, 1.4, 5]
    camera.position.set(dx, dy, dz).normalize().multiplyScalar(dist)
    camera.lookAt(0, 0, 0)
    azimuth.current = 0
    elevation.current = Math.atan2(dy, dz)
    controls.current?.update()
  }, [camera, size.width, size.height, swing])

  useFrame(({ clock }, dt) => {
    const c = controls.current
    if (!swing || !c) return
    const p = camera.position
    const r3 = p.length()
    const held = card && performance.now() - cardPoke.at < CARD_HOLD_MS
    if (dragging.current || held) {
      azimuth.current = Math.atan2(p.x, p.z) // follow the visitor's hand, and stay put while they look around
      elevation.current = Math.asin(p.y / r3)
      return
    }
    const t = clock.elapsedTime * (card ? 0.5 : 0.55)
    const targetAz = reduced ? 0 : (card ? CARD_TURN : SWING) * Math.sin(t)
    let delta = targetAz - azimuth.current
    delta -= Math.round(delta / (Math.PI * 2)) * Math.PI * 2 // the short way round, never the long one
    // ease toward the sway, so letting go never jumps; worked out from elapsed time, so a slow frame rate can't slow the return
    const ease = 1 - Math.exp(-(card ? 4.5 : 3.1) * Math.min(dt, 0.1))
    azimuth.current += delta * ease
    if (card) {
      const targetEl = reduced ? CARD_BASE : CARD_BASE + CARD_TIP * Math.cos(t)
      elevation.current += (targetEl - elevation.current) * ease
      const flat = r3 * Math.cos(elevation.current)
      camera.position.set(Math.sin(azimuth.current) * flat, r3 * Math.sin(elevation.current), Math.cos(azimuth.current) * flat)
    } else {
      const radius = Math.hypot(p.x, p.z)
      camera.position.x = Math.sin(azimuth.current) * radius
      camera.position.z = Math.cos(azimuth.current) * radius
    }
    camera.lookAt(0, 0, 0)
    c.update()
  })

  return (
    <OrbitControls
      ref={controls}
      enablePan={false}
      enableZoom={false}
      enableDamping
      autoRotate={!reduced && !swing}
      autoRotateSpeed={1.1}
      // the card can be tipped almost all the way over, top or bottom; the others stay upright
      minPolarAngle={card ? 0.02 : 0.9}
      maxPolarAngle={card ? Math.PI - 0.02 : Math.PI / 1.9}
      onStart={() => (dragging.current = true)}
      onEnd={() => {
        dragging.current = false
      }}
    />
  )
}

// The object beside the project list. Closing a row fades it out; switching rows fades the old one out, swaps it
// while it's invisible, then fades the new one in, same as the experience scenes.
// `active` is whether the Projects page is on screen. The viewer is mounted before then (see App) so its objects are
// built and compiled while the visitor is still on the home page, and it just fades in when they arrive.
export default function ProjectsViz({ active = true }: { active?: boolean }) {
  const open = useStore((s) => s.projectOpen)
  const project = open === null ? null : projects[open]

  const [shown, setShown] = useState<Project | null>(project)
  const [visible, setVisible] = useState(project !== null)

  // Warm-up: building an object, compiling its materials and creating the WebGL context all take a moment. If that
  // happens at the instant of the first click, the slide and fade stutter. So every project's object is built quietly,
  // one at a time, shortly after the page appears. Clicking one then just reveals it.
  // how sharp to draw: up to 1.5 pixels per CSS pixel, dropping to 1 if the frame rate falls
  const [quality, setQuality] = useState(1.5)
  const [warm, setWarm] = useState(0)
  useEffect(() => {
    if (warm >= projects.length + 1) return
    // one after another, straight away: the page is still arriving, so any hitch lands before anyone is looking at an
    // object. Waiting for quiet moments just pushed it to when a visitor was already watching one.
    const t = window.setTimeout(() => setWarm((n) => n + 1), warm === 0 ? 150 : warm > projects.length - 1 ? 600 : 250)
    return () => window.clearTimeout(t)
  }, [warm])

  useEffect(() => {
    if (!project) {
      setVisible(false)
      return
    }
    if (!shown || shown === project) {
      setShown(project)
      setVisible(true)
      return
    }
    setVisible(false)
    const t = window.setTimeout(() => {
      setShown(project)
      setVisible(true)
    }, FADE_MS)
    return () => window.clearTimeout(t)
  }, [project, shown])

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: active ? 1 : 0 }}
      transition={{ duration: 0.4 }}
      className="pointer-events-none absolute bottom-12 left-6 right-6 h-[32vh] lg:bottom-auto lg:left-auto lg:right-10 lg:top-32 lg:h-[min(72vh,40rem)] lg:w-[42vw]"
    >
      <div aria-hidden className={`h-full w-full transition-opacity duration-500 ${visible ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'}`}>
        <Canvas frameloop={active || warm <= projects.length ? 'always' : 'never'} dpr={[1, quality]} gl={{ alpha: true, antialias: true }} camera={{ fov: 40, near: 0.1, far: 60, position: [3, 2, 6] }}>
          <PerformanceMonitor flipflops={2} onDecline={() => setQuality(1)} />
          <ProjectLights shape={shown?.shape ?? null} />
          {projects.map((p, i) =>
            i < warm || p === shown ? <ProjectObject key={p.id} shape={p.shape} play={visible} active={p === shown} /> : null,
          )}
          <Rig swing={shown?.shape === 'robot' || shown?.shape === 'card' || shown?.shape === 'qr'} card={shown?.shape === 'card' || shown?.shape === 'qr'} />
        </Canvas>
      </div>
    </motion.div>
  )
}
