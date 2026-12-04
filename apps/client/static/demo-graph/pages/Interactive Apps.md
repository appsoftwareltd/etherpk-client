---
title: Interactive Apps
---
A page can hold a small app: a fenced block marked `app`, with HTML, CSS and script inside it. It runs right here while the cursor is somewhere else. Click **Edit code** on either one below to see what it is made of, change something, and click away.

An app runs in a frame of its own. It cannot read your notes or use the network, so one written by an agent, or by someone you share a graph with, is safe to open.

## A Monstera you can turn

Drag it round. The slider grows more leaves, which is more than can be said for the real one in a dark corner (see [[Monstera]]).

```app
<title>Monstera in 3D</title>
<meta name="etherpk:height" content="480">
<script type="importmap">
  { "imports": { "three": "../assets/three-module-min-0-170-0.08fd7545.js" } }
</script>
<style>
  html, body { height: 100%; }
  body { padding: 0; overflow: hidden; background: radial-gradient(circle at 50% 30%, color-mix(in srgb, var(--app-accent) 16%, var(--app-background)), var(--app-background) 72%); }
  canvas { display: block; width: 100%; height: 100%; touch-action: none; cursor: grab; }
  canvas:active { cursor: grabbing; }
  .controls { position: absolute; left: 12px; bottom: 12px; display: flex; gap: 14px; align-items: center; padding: 6px 12px; border: 1px solid var(--app-border); border-radius: 8px; background: var(--app-background); font-size: 14px; }
  .controls label { display: flex; gap: 6px; align-items: center; }
</style>
<canvas id="scene" aria-label="A potted Monstera, drawn in three dimensions"></canvas>
<div class="controls">
  <label>Leaves <input id="leaves" type="range" min="3" max="14" value="8"></label>
  <label><input id="turn" type="checkbox" checked> Turn</label>
</div>
<script type="module">
  import * as THREE from 'three'

  const canvas = document.getElementById('scene')
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100)
  camera.position.set(0, 3.2, 12)
  camera.lookAt(0, 2.1, 0)

  scene.add(new THREE.HemisphereLight(0xe6f1ff, 0x4a3524, 1.25))
  const sun = new THREE.DirectionalLight(0xfff0d2, 2.6)
  sun.position.set(4, 9, 5)
  sun.castShadow = true
  sun.shadow.mapSize.set(1024, 1024)
  sun.shadow.normalBias = 0.06
  Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 6, bottom: -2 })
  scene.add(sun)

  // The floor only holds the shadow, so the page's own colour shows through.
  const floor = new THREE.Mesh(new THREE.CircleGeometry(7, 64), new THREE.ShadowMaterial({ opacity: 0.22 }))
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  scene.add(floor)

  const plant = new THREE.Group()
  scene.add(plant)

  const clay = new THREE.MeshStandardMaterial({ color: 0xb8643d, roughness: 0.85, side: THREE.DoubleSide })
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 0.8, 1.3, 48, 1, true), clay)
  pot.position.y = 0.65
  pot.castShadow = true
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.16, 0.075, 12, 48), clay)
  rim.rotation.x = Math.PI / 2
  rim.position.y = 1.3
  rim.castShadow = true
  const base = new THREE.Mesh(new THREE.CircleGeometry(0.8, 48), clay)
  base.rotation.x = Math.PI / 2
  base.position.y = 0.01
  const soil = new THREE.Mesh(new THREE.CircleGeometry(1.12, 48), new THREE.MeshStandardMaterial({ color: 0x2c1e15, roughness: 1 }))
  soil.rotation.x = -Math.PI / 2
  soil.position.y = 1.18
  soil.receiveShadow = true
  plant.add(pot, rim, base, soil)

  // One leaf: a heart with the holes a Monstera is known for, bent along its length and cupped.
  const outline = new THREE.Shape()
  outline.moveTo(0, 0)
  outline.bezierCurveTo(0.95, 0.05, 1.15, 1.25, 0, 2.05)
  outline.bezierCurveTo(-1.15, 1.25, -0.95, 0.05, 0, 0)
  for (const [x, y, rx, ry, turn] of [[0.4, 0.72, 0.11, 0.27, -0.55], [-0.4, 0.72, 0.11, 0.27, 0.55], [0.33, 1.22, 0.085, 0.21, -0.75], [-0.33, 1.22, 0.085, 0.21, 0.75]]) {
    const hole = new THREE.Path()
    hole.absellipse(x, y, rx, ry, 0, Math.PI * 2, false, turn)
    outline.holes.push(hole)
  }
  const leafShape = new THREE.ShapeGeometry(outline, 28)
  const at = leafShape.attributes.position
  for (let i = 0; i < at.count; i++) at.setZ(i, 0.24 * at.getX(i) ** 2 - 0.09 * at.getY(i) ** 2)
  leafShape.computeVertexNormals()

  const stemColour = new THREE.MeshStandardMaterial({ color: 0x3f7d3a, roughness: 0.7 })
  const leaves = new THREE.Group()
  plant.add(leaves)
  let holders = []

  function grow(count) {
    for (const child of [...leaves.children]) {
      leaves.remove(child)
      if (child.geometry !== leafShape) child.geometry?.dispose()
    }
    holders = []
    for (let i = 0; i < count; i++) {
      const along = (i + 0.5) / count
      const angle = i * 2.39996
      const reach = 0.8 + 1.55 * along
      const from = new THREE.Vector3(Math.cos(angle) * 0.22, 1.18, Math.sin(angle) * 0.22)
      const to = new THREE.Vector3(Math.cos(angle) * reach, 4.0 - 2.0 * along + (i % 2) * 0.22, Math.sin(angle) * reach)
      const bend = from.clone().lerp(to, 0.55)
      bend.y += 0.95
      bend.x *= 0.5
      bend.z *= 0.5
      const stem = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([from, bend, to]), 24, 0.036, 8), stemColour)
      stem.castShadow = true
      const colour = new THREE.Color().setHSL(0.33 + 0.03 * Math.sin(i * 1.7), 0.5, 0.25 + 0.08 * along)
      const leaf = new THREE.Mesh(leafShape, new THREE.MeshStandardMaterial({ color: colour, roughness: 0.5, side: THREE.DoubleSide }))
      leaf.scale.setScalar(0.55 + 0.5 * along)
      leaf.castShadow = true
      leaf.receiveShadow = true
      // The leaf lies flat with its tip away from the pot, then droops.
      const holder = new THREE.Group()
      holder.position.copy(to)
      holder.rotation.order = 'YXZ'
      holder.rotation.y = -Math.PI / 2 - angle
      holder.userData = { droop: -Math.PI / 2 - 0.3 - 0.45 * along, beat: i * 1.3 }
      holder.add(leaf)
      leaves.add(stem, holder)
      holders.push(holder)
    }
  }

  // Dust in the light, for no reason but that it looks nice.
  const dust = new Float32Array(240 * 3)
  for (let i = 0; i < dust.length; i += 3) {
    const radius = 2 + Math.random() * 3.5
    const angle = Math.random() * Math.PI * 2
    dust.set([Math.cos(angle) * radius, 0.6 + Math.random() * 5, Math.sin(angle) * radius], i)
  }
  const motes = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(dust, 3)), new THREE.PointsMaterial({ color: 0xffe2a8, size: 0.045, transparent: true, opacity: 0.8 }))
  scene.add(motes)

  const count = document.getElementById('leaves')
  const turn = document.getElementById('turn')
  count.addEventListener('input', () => grow(Number(count.value)))
  grow(Number(count.value))

  let dragging = null
  canvas.addEventListener('pointerdown', (event) => {
    dragging = event.clientX
    canvas.setPointerCapture(event.pointerId)
  })
  canvas.addEventListener('pointermove', (event) => {
    if (dragging === null) return
    plant.rotation.y += (event.clientX - dragging) * 0.01
    dragging = event.clientX
  })
  canvas.addEventListener('pointerup', () => (dragging = null))
  canvas.addEventListener('pointercancel', () => (dragging = null))

  new ResizeObserver(() => {
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    if (width === 0 || height === 0) return
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
  }).observe(canvas)

  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  renderer.setAnimationLoop((time) => {
    const seconds = time / 1000
    if (turn.checked && dragging === null && !still) plant.rotation.y += 0.004
    for (const holder of holders) holder.rotation.x = holder.userData.droop + (still ? 0 : Math.sin(seconds * 1.1 + holder.userData.beat) * 0.045)
    motes.rotation.y = still ? 0 : seconds * 0.03
    renderer.render(scene, camera)
  })
</script>
```

The drawing is done by three.js, a library for 3D in a browser. The `importmap` near the top says where it comes from: a copy kept in this graph's files, so the app works with no connection and nothing is fetched when the page opens.

## A watering calculator

The formula from [[Watering]], with sliders. This one needs no library at all.

```app
<title>Watering calculator</title>
<style>
  body { display: grid; gap: 14px; max-width: 32rem; }
  label { display: grid; grid-template-columns: 9.5rem 1fr 4.5rem; gap: 10px; align-items: center; }
  input[type="range"] { accent-color: var(--app-accent); }
  p { margin: 0; }
  #days { font-size: 2rem; font-weight: 600; }
  small { color: var(--app-muted); font-size: 14px; }
</style>
<label>Pot volume <input id="litres" type="range" min="0.5" max="10" step="0.5" value="1"> <span id="litresValue"></span></label>
<label>Room temperature <input id="celsius" type="range" min="10" max="32" step="1" value="18"> <span id="celsiusValue"></span></label>
<p>Water about every <output id="days" for="litres celsius"></output> days.</p>
<small>Check the soil first. The formula has never met your plant.</small>
<script type="module">
  const litres = document.getElementById('litres')
  const celsius = document.getElementById('celsius')
  function show() {
    const days = (7 * litres.value) / (1 + 0.05 * (celsius.value - 18))
    document.getElementById('litresValue').textContent = `${litres.value} l`
    document.getElementById('celsiusValue').textContent = `${celsius.value} °C`
    document.getElementById('days').textContent = days.toFixed(days < 10 ? 1 : 0)
  }
  litres.addEventListener('input', show)
  celsius.addEventListener('input', show)
  show()
</script>
```

## Make one

Type three backticks and `app` on an empty line, press Enter, and write some HTML. Or ask an agent to write one into a page for you: a quiz, a chart of something you measured, a diagram that moves.
