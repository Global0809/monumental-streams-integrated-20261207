import * as THREE from './vendor/three.module.js'

const SITE_POSITIONS = [
  [-41, 2.4, 4],
  [-22, 3.9, -5],
  [0, 4.6, 0],
  [21, 3.5, -8],
  [41, 2.8, 1],
]

const SITE_COLORS = ['#e9bd85', '#ef9d79', '#95e2ae', '#b8aaf5', '#7fcaed']
const SOFT_BRASS = 0xc39361
const STAR_DUST = 0xb9b6c3
const noise = (x, z) => {
  const value = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123
  return value - Math.floor(value)
}
const lerp = THREE.MathUtils.lerp
const clamp = THREE.MathUtils.clamp

function makeSites(worlds) {
  return worlds.map((world, index) => {
    const defaultPosition = [index * 20 - (worlds.length - 1) * 10, 3, 0]
    const position = new THREE.Vector3(...(SITE_POSITIONS[index] ?? defaultPosition))
    const color = /^#[0-9a-f]{6}$/i.test(world.color) ? world.color : SITE_COLORS[index % SITE_COLORS.length]
    return {
      color: new THREE.Color(color),
      position,
      anchor: position.clone().add(new THREE.Vector3(0, [6.8, 6.5, 8.3, 6.7, 7.0][index] ?? 6.5, 0)),
    }
  })
}

function makeTerrainHeight(sites) {
  return (x, z) => {
    const ridge = 2.3 * Math.exp(-((z + 7) ** 2) / 680)
    const valley = -3.1 * Math.exp(-((z - 28 + 2.5 * Math.sin(x * 0.1)) ** 2) / 290)
    const spines = 2.3 * Math.sin(x * 0.113 + z * 0.166)
      + 1.15 * Math.sin(z * 0.29 - x * 0.052)
      + 0.58 * Math.sin((x + z) * 0.49)
    const shelf = ridge + valley + spines
    const escarpments = Math.max(0, -z - 20) * (
      0.045 + 0.14 * (Math.sin(0.08 * x - 0.045 * z) ** 2)
    )
    let y = shelf + escarpments
    for (const site of sites) {
      const distance = Math.hypot(site.position.x - x, site.position.z - z)
      const influence = 1 - THREE.MathUtils.smoothstep(distance, 4.9, 10.5)
      y = lerp(y, site.position.y - 0.29, influence)
    }
    return y
  }
}

function addTerrain(scene, heightAt) {
  const rows = []
  const cells = []
  const resolution = 3.24
  for (let row = 0; row < 45; row += 1) {
    const vertices = []
    for (let column = 0; column < 80; column += 1) {
      const x = (column - 40) * resolution + (noise(column, row) - 0.5) * 1.77
      const z = (row - 27) * resolution + (noise(row + 21, column) - 0.5) * 1.77
      const y = heightAt(x, z) + (noise(row * 3, column + 19) - 0.5) * 0.52
      vertices.push(new THREE.Vector3(x, y, z))
    }
    rows.push(vertices)
  }
  const positions = []
  const colors = []
  const dark = new THREE.Color('#283240')
  const slate = new THREE.Color('#596477')
  const oxidized = new THREE.Color('#68565a')
  const color = new THREE.Color()
  const appendFace = (a, b, c, variation, strata) => {
    const h = (a.y + b.y + c.y) / 3
    const position = (a.x + b.x + c.x) / 3
    color.copy(dark).lerp(slate, clamp(0.23 + variation * 0.42 + h * 0.018, 0, 1))
    color.lerp(oxidized, clamp(0.12 + 0.20 * Math.sin(position * 0.067 + strata * 0.5), 0, 0.5))
    color.multiplyScalar(0.70 + variation * 0.34)
    for (const v of [a, b, c]) {
      positions.push(v.x, v.y, v.z)
      colors.push(color.r, color.g, color.b)
    }
  }
  for (let row = 0; row < rows.length - 1; row += 1) {
    const cellRow = []
    for (let col = 0; col < rows[row].length - 1; col += 1) {
      const [a, b] = [rows[row][col], rows[row][col + 1]]
      const [c, d] = [rows[row + 1][col], rows[row + 1][col + 1]]
      const triangles = noise(col, row + 10) > 0.5 ? [[a, c, d], [a, d, b]] : [[a, c, b], [b, c, d]]
      cellRow.push(triangles)
      appendFace(...triangles[0], noise(col, row), row)
      appendFace(...triangles[1], noise(col + 99, row), row)
    }
    cells.push(cellRow)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  const terrain = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ vertexColors: true }))
  scene.add(terrain)

  return (x, z) => {
    const row = Math.floor(z / resolution + 27)
    const col = Math.floor(x / resolution + 40)
    // The mesh's jittered vertices make the geometric height differ from the
    // terrain generator. Sample the local triangles so the route stays above it.
    for (let j = row - 1; j <= row + 1; j += 1) {
      for (let i = col - 1; i <= col + 1; i += 1) {
        for (const [a, b, c] of cells[j]?.[i] ?? []) {
          const determinant = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z)
          const u = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / determinant
          const v = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / determinant
          const w = 1 - u - v
          if (Math.min(u, v, w) >= -0.0001) return a.y * u + b.y * v + c.y * w
        }
      }
    }
    return heightAt(x, z)
  }
}

function addRidges(scene) {
  const ridges = [
    { offset: -86, height: 19, color: 0x343346, amplitude: 0.098 },
    { offset: -65, height: 13, color: 0x2c2936, amplitude: 0.114 },
    { offset: -50, height: 11, color: 0x333642, amplitude: 0.126 },
  ]
  for (const [index, ridge] of ridges.entries()) {
    const positions = []
    const colors = []
    const base = new THREE.Color(ridge.color)
    function peak(x) {
      const a = Math.sin(x * ridge.amplitude + index + 1.9) ** 2
      const b = Math.sin(x * 0.069 - index * 1.7) ** 2
      return ridge.height * (0.24 + noise(x, index) * 0.28 + a * b)
    }
    for (let x = -150; x < 150; x += 6) {
      const top = peak(x)
      const next = peak(x + 6)
      const ragged = noise(x, index + 7) * 9
      const front = ridge.offset + 16 + ragged
      const adjacent = ridge.offset + 16 + noise(x + 6, index + 7) * 9
      const vertices = [
        [x, top, ridge.offset], [x, -2, front], [x + 6, next, ridge.offset],
        [x + 6, next, ridge.offset], [x, -2, front], [x + 6, -2, adjacent],
      ]
      for (const [i, vertex] of vertices.entries()) {
        positions.push(...vertex)
        const color = base.clone().multiplyScalar((i < 3 ? 0.83 : 0.63) + noise(x, index + 9) * 0.45)
        colors.push(color.r, color.g, color.b)
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    scene.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
    })))
  }
}

function makeSky() {
  const material = new THREE.ShaderMaterial({
    depthWrite: false,
    side: THREE.BackSide,
    uniforms: {
      topColor: { value: new THREE.Color('#0a101e') },
      lowColor: { value: new THREE.Color('#181925') },
      airColor: { value: new THREE.Color('#69565e') },
      sunColor: { value: new THREE.Color('#dfb68c') },
    },
    vertexShader: `
      varying vec3 worldPoint;
      void main() {
        worldPoint = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 worldPoint;
      uniform vec3 topColor;
      uniform vec3 lowColor;
      uniform vec3 airColor;
      uniform vec3 sunColor;
      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.54);
      }
      float valueNoise(vec2 p) {
        vec2 cell = floor(p);
        vec2 blend = smoothstep(vec2(0.0), vec2(1.0), fract(p));
        return mix(mix(hash(cell), hash(cell + vec2(1.0, 0.0)), blend.x),
          mix(hash(cell + vec2(0.0, 1.0)), hash(cell + vec2(1.0, 1.0)), blend.x), blend.y);
      }
      void main() {
        vec3 direction = normalize(worldPoint - cameraPosition);
        float altitude = direction.y + 0.014;
        float horizon = exp(-abs(altitude) * 14.0);
        vec3 night = mix(lowColor, topColor, smoothstep(-0.05, 0.23, altitude));
        vec3 color = mix(night, airColor, 0.74 * horizon);
        vec3 moon = normalize(vec3(0.24, 0.072, -1.0));
        float distanceToMoon = distance(direction, moon);
        float halo = exp(-distanceToMoon * 12.0);
        color += sunColor * halo * 0.32;
        float disc = 1.0 - smoothstep(0.045, 0.047, distanceToMoon);
        float umbra = smoothstep(0.012, 0.063, distance(direction, normalize(moon + vec3(-0.014, 0.014, 0.0))));
        if (disc > 0.0) {
          float lunarStone = valueNoise(direction.xy * 194.0) * 0.13 + valueNoise(direction.xy * 615.0) * 0.055;
          color = mix(color, sunColor * (0.69 + lunarStone) * (0.43 + umbra * 0.57), disc);
        }
        float dither = (hash(gl_FragCoord.xy) - 0.5) * 0.002;
        gl_FragColor = vec4(color + dither, 1.0);
        #include <colorspace_fragment>
      }
    `,
  })
  const sky = new THREE.Mesh(new THREE.SphereGeometry(178, 24, 16), material)
  sky.renderOrder = -2
  return sky
}

function addStars(scene) {
  const positions = []
  const colors = []
  const pale = new THREE.Color(STAR_DUST)
  for (let i = 0; i < 540; i += 1) {
    const azimuth = noise(i, 63) * Math.PI * 2
    const y = 13 + noise(i, 38) * 85
    const radial = 147 * Math.sqrt(1 - (y / 147) ** 2)
    const glitter = pale.clone().multiplyScalar(0.17 + noise(i, 1) ** 9 * 0.51)
    positions.push(Math.cos(azimuth) * radial, y, Math.sin(azimuth) * radial)
    colors.push(glitter.r, glitter.g, glitter.b)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  const stars = new THREE.Points(geometry, new THREE.PointsMaterial({
    size: 1.1,
    sizeAttenuation: false,
    transparent: true,
    opacity: 0.7,
    depthWrite: false,
    vertexColors: true,
    fog: false,
  }))
  scene.add(stars)
}

function addStoneScatter(scene, heightAt, sites) {
  const geometry = new THREE.IcosahedronGeometry(1, 0)
  const stone = new THREE.MeshLambertMaterial({ color: 0xb0aeaf, flatShading: true })
  const positions = []
  for (let i = 0; i < 630; i += 1) {
    const x = (noise(i, 123) - 0.5) * 205
    const z = (noise(i, 89) - 0.5) * 132 - 16
    const nearSite = sites.some(site => site.position.distanceToSquared(new THREE.Vector3(x, site.position.y, z)) < 66)
    if (!nearSite && (z > 8 || z < -13)) positions.push([x, z, i])
  }
  const rocks = new THREE.InstancedMesh(geometry, stone, positions.length)
  const transform = new THREE.Object3D()
  const color = new THREE.Color()
  for (const [index, [x, z, seed]] of positions.entries()) {
    const size = 0.32 + noise(seed, 66) ** 2 * 2.28
    transform.position.set(x, heightAt(x, z) + size * 0.15, z)
    transform.rotation.set(noise(seed, 3) * 1.9, noise(seed, 22) * 5.5, noise(seed, 9) * 0.8)
    transform.scale.set(size, size * (0.68 + noise(seed, 40) * 1.18), size * 0.93)
    transform.updateMatrix()
    rocks.setMatrixAt(index, transform.matrix)
    color.setHSL(0.59 + noise(seed, 2) * 0.08, 0.081, 0.29 + noise(seed, 41) * 0.26)
    rocks.setColorAt(index, color)
  }
  scene.add(rocks)
}

function addTransitLine(scene, sites, heightAt) {
  if (sites.length < 2) return
  const curve = new THREE.CatmullRomCurve3(sites.map(site => site.position))
  const positions = []
  const indices = []
  const edgePositions = [[], []]
  const dimensions = 360
  const tangent = new THREE.Vector3()
  for (let step = 0; step <= dimensions; step += 1) {
    const time = step / dimensions
    const point = curve.getPoint(time)
    point.z += 2.6 * Math.sin(step * 0.068) * Math.sin(Math.PI * time)
    curve.getTangent(time, tangent)
    const halfWidth = 0.72
    const offsets = [-halfWidth, halfWidth]
    for (const [side, width] of offsets.entries()) {
      const x = point.x - tangent.z * width
      const z = point.z + tangent.x * width
      const y = heightAt(x, z) + 0.25
      positions.push(x, y, z)
      edgePositions[side].push(new THREE.Vector3(x, y + 0.035, z))
    }
    const a = step * 2
    if (step < dimensions) indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
  }
  const deck = new THREE.BufferGeometry()
  deck.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  deck.setIndex(indices)
  scene.add(new THREE.Mesh(deck, new THREE.MeshBasicMaterial({
    color: 0x26262c,
    side: THREE.DoubleSide,
  })))
  for (const edge of edgePositions) {
    const material = new THREE.LineBasicMaterial({ color: SOFT_BRASS, transparent: true, opacity: 0.67, depthWrite: false })
    const edgeGeometry = new THREE.BufferGeometry().setFromPoints(edge)
    scene.add(new THREE.Line(edgeGeometry, material))
  }
  const markerMaterial = new THREE.MeshBasicMaterial({ color: 0xf3ce8a })
  const markers = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 0.06, 0.31), markerMaterial, dimensions / 3)
  const transform = new THREE.Object3D()
  for (let step = 0; step < dimensions; step += 3) {
    const index = step * 6
    const a = new THREE.Vector3(...positions.slice(index, index + 3))
    const b = new THREE.Vector3(...positions.slice(index + 3, index + 6))
    transform.position.copy(a).lerp(b, 0.5)
    transform.position.y += 0.032
    transform.rotation.set(0, Math.atan2(a.x - b.x, a.z - b.z), 0)
    transform.updateMatrix()
    markers.setMatrixAt(step / 3, transform.matrix)
  }
  scene.add(markers)
}

function mesh(group, geometry, material, x, y, z) {
  const object = new THREE.Mesh(geometry, material)
  object.position.set(x, y, z)
  group.add(object)
  return object
}
const polyColumn = (top, bottom, height, sides = 8) => new THREE.CylinderGeometry(top, bottom, height, sides)

function makeGate(group, palette) {
  const { stone, metal, light, bright } = palette
  const radius = 2.6
  for (const side of [-1, 1]) {
    const rib = mesh(group, new THREE.TorusGeometry(radius, 0.39, 5, 18, Math.PI - 0.11), stone, 0, 2.91, 0)
    rib.rotation.z = side === 1 ? -1.47 : 1.67
    const trim = mesh(group, new THREE.TorusGeometry(radius - 0.23, 0.047, 3, 20, Math.PI - 0.13), bright, 0, 2.91, 0.34)
    trim.rotation.z = side === 1 ? -1.46 : 1.68
    const buttress = mesh(group, new THREE.BoxGeometry(0.55, 3.2, 1.05), metal, side * 2.52, 1.48, -0.05)
    buttress.rotation.z = -side * 0.18
  }
  const heart = mesh(group, new THREE.OctahedronGeometry(0.69), light, 0, 2.94, 0.08)
  heart.scale.set(0.77, 1.13, 0.65)
  const seam = mesh(group, new THREE.BoxGeometry(0.048, 3.25, 0.048), bright, 0, 2.94, 0.1)
  seam.rotation.z = -0.15
}

function curveMesh(group, points, width, material) {
  const curve = new THREE.CatmullRomCurve3(points.map(position => new THREE.Vector3(...position)))
  return mesh(group, new THREE.TubeGeometry(curve, 36, width, 4, false), material, 0, 0, 0)
}

function makeThread(group, palette) {
  const { stone, metal, bright, light } = palette
  for (const side of [-1, 1]) {
    const needle = mesh(group, polyColumn(0.13, 0.6, 5.1, 4), stone, side * 2.4, 2.52, side * 0.26)
    needle.rotation.z = side * 0.23
    mesh(group, polyColumn(0.51, 0.76, 0.48, 6), metal, side * 2.42, 0.28, side * 0.26)
  }
  for (let n = 0; n < 4; n += 1) {
    const offset = n * 0.16
    curveMesh(group, [
      [-3.0, 4.84 - offset, -0.28],
      [-1.34, 3.4 + offset, 2.12 - n * 0.25],
      [0.0, 1.98 + offset * 1.6, 0.40],
      [1.33, 3.45 + offset, -1.9 + n * 0.26],
      [3.03, 4.84 - offset, 0.23],
    ], n === 0 ? 0.059 : 0.026, n === 0 ? bright : light)
  }
  const crystal = mesh(group, new THREE.IcosahedronGeometry(0.62, 0), metal, 0, 2.14, 0.0)
  crystal.scale.set(0.56, 1.05, 0.56)
}

function makeEnergy(group, palette) {
  const { stone, metal, light, bright } = palette
  for (const [index, angle] of [0.2, 2.25, 4.29].entries()) {
    const shaft = mesh(group, polyColumn(0.62, 0.9, 3.3 + index * 0.47, 4), stone, Math.cos(angle) * 2.36, 1.6, Math.sin(angle) * 2.36)
    shaft.rotation.set(0.13, angle, Math.cos(angle) * 0.28)
    mesh(group, polyColumn(0.49, 0.65, 0.08, 4), bright, shaft.position.x, 0.72, shaft.position.z).rotation.y = angle
  }
  const outer = mesh(group, new THREE.IcosahedronGeometry(1.3, 0), metal, 0.0, 4.84, -0.12)
  outer.scale.set(0.83, 2.08, 0.91)
  outer.rotation.set(0, 0.17, -0.17)
  const core = mesh(group, new THREE.OctahedronGeometry(0.94, 0), bright, 0.33, 4.77, 0.69)
  core.scale.set(0.73, 2.21, 0.34)
  core.rotation.z = -0.17
  for (const [index, angle] of [0.4, Math.PI * 0.71].entries()) {
    const arc = mesh(group, new THREE.TorusGeometry(2.84 + index * 0.32, 0.042, 3, 36, Math.PI * 1.75), light, 0, 2.67 + index * 0.4, 0)
    arc.rotation.set(1.14, angle, index)
  }
}

function makeOrrery(group, palette) {
  const { stone, metal, light, bright } = palette
  mesh(group, polyColumn(1.90, 2.68, 0.58, 8), stone, 0, 0.24, 0)
  mesh(group, polyColumn(0.37, 0.80, 2.12, 6), metal, 0, 1.32, 0)
  const globe = mesh(group, new THREE.IcosahedronGeometry(1.14, 1), stone, 0, 3.64, 0)
  globe.rotation.set(0.4, 0.7, 0.22)
  for (const [index, angle] of [-0.6, 0.51, 1.36].entries()) {
    const orbit = mesh(group, new THREE.TorusGeometry(2.45 + index * 0.19, 0.051, 3, 38), index === 1 ? light : bright, 0, 3.66, 0)
    orbit.rotation.set(angle, index * 0.86, index * 0.65)
  }
  for (const [x, y, z, radius] of [[2.73, 3.7, 0.43, 0.22], [-0.47, 5.72, 1.39, 0.14], [-1.63, 2.27, 2.09, 0.13]]) {
    mesh(group, new THREE.OctahedronGeometry(radius), bright, x, y, z)
  }
}

function makeSignal(group, palette) {
  const { stone, metal, light, bright } = palette
  for (const side of [-1, 1]) {
    const mast = mesh(group, polyColumn(0.16, 0.67, 5.17, 4), stone, side * 2.27, 2.51, 0)
    mast.rotation.z = side * 0.11
    mesh(group, new THREE.BoxGeometry(0.44, 0.08, 0.8), bright, side * 2.32, 1.31, 0.1)
  }
  const radiator = mesh(group, new THREE.ConeGeometry(2.57, 1.16, 7, 1, true), metal, 0, 4.07, 0)
  radiator.rotation.set(Math.PI * 0.57, 0.15, -0.21)
  const rim = mesh(group, new THREE.TorusGeometry(2.57, 0.065, 4, 7), bright, 0.13, 3.91, 0.52)
  rim.rotation.set(0.21, 0.15, 0.28)
  const star = mesh(group, new THREE.OctahedronGeometry(0.49), light, 0.05, 4.1, 1.0)
  star.scale.y = 1.60
  mesh(group, new THREE.BoxGeometry(0.07, 5.45, 0.07), light, 0, 2.81, 0.25)
}

function addLandmarks(scene, sites) {
  const sculptors = [makeGate, makeThread, makeEnergy, makeOrrery, makeSignal]
  const polishedStone = new THREE.MeshLambertMaterial({ color: 0x4b5260, side: THREE.DoubleSide, flatShading: true })
  const rimMetal = new THREE.MeshLambertMaterial({ color: 0x886e58, side: THREE.DoubleSide, flatShading: true })
  const footStone = new THREE.MeshLambertMaterial({ color: 0x292f3a, flatShading: true })
  const footGeometry = polyColumn(4.34, 4.71, 0.73, 9)
  const trimGeometry = polyColumn(4.27, 4.37, 0.12, 9)
  const interiorGeometry = polyColumn(3.83, 4.04, 0.16, 9)
  for (const [index, site] of sites.entries()) {
    const group = new THREE.Group()
    group.position.copy(site.position)
    group.rotation.y = index % 2 === 0 ? 0.22 : -0.11
    scene.add(group)
    const light = new THREE.MeshBasicMaterial({ color: site.color.clone().multiplyScalar(0.74) })
    const bright = new THREE.MeshBasicMaterial({ color: site.color.clone().multiplyScalar(1.32), side: THREE.DoubleSide })
    const palette = { stone: polishedStone, metal: rimMetal, light, bright }
    mesh(group, footGeometry, footStone, 0, -0.27, 0)
    mesh(group, trimGeometry, rimMetal, 0, 0.13, 0)
    mesh(group, interiorGeometry, polishedStone, 0, 0.18, 0)
    for (const angle of [0.41, 2.51, 4.66]) {
      mesh(group, polyColumn(0.053, 0.063, 0.82, 4), light, Math.cos(angle) * 4.15, 0.54, Math.sin(angle) * 4.15)
    }
    sculptors[index % sculptors.length](group, palette)
  }
}

function addLights(scene) {
  scene.add(new THREE.HemisphereLight(0xb7c6e2, 0x535061, 2.15))
  const dawn = new THREE.DirectionalLight(0xffd6ad, 2.32)
  dawn.position.set(-17, 22, -11)
  scene.add(dawn)
  const blue = new THREE.DirectionalLight(0x9ab8df, 0.68)
  blue.position.set(17, 13, 22)
  scene.add(blue)
}

export function createLandscape(canvas, worlds) {
  const context = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'low-power' })
  if (!context) return null
  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true })
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.07
  const scene = new THREE.Scene()
  scene.fog = new THREE.FogExp2(0x343246, 0.0093)
  const camera = new THREE.PerspectiveCamera(46, 1, 0.10, 380)
  const sites = makeSites(worlds)
  const heightAt = makeTerrainHeight(sites)
  const sky = makeSky()
  scene.add(sky)
  addStars(scene)
  addRidges(scene)
  const surfaceHeight = addTerrain(scene, heightAt)
  addStoneScatter(scene, surfaceHeight, sites)
  addTransitLine(scene, sites, surfaceHeight)
  addLandmarks(scene, sites)
  addLights(scene)

  let previousWidth = 0
  let previousHeight = 0
  const aim = new THREE.Vector3()
  const position = new THREE.Vector3()
  const projection = new THREE.Vector3()
  function render({ width, height, progress, panorama, xParallax, yParallax }) {
    if (width !== previousWidth || height !== previousHeight) {
      camera.aspect = width / height
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, width < 820 ? 1.48 : 1.62))
      renderer.setSize(width, height, false)
      previousWidth = width
      previousHeight = height
    }
    const isPortrait = width / height < 1.06
    const index = Math.floor(progress)
    const start = sites[index]?.position ?? position.set(0, 3.5, 0)
    const end = sites[index + 1]?.position ?? start
    position.copy(start).lerp(end, progress - index)
    const overview = isPortrait ? 0 : panorama
    const eye = isPortrait ? 32 : 38
    const focusX = position.x - (isPortrait ? 0 : 6.9)
    const shortPortraitOffset = isPortrait ? 5.25 * (1 - THREE.MathUtils.smoothstep(height, 570, 811)) : 0
    const wideShortOffset = !isPortrait && width < 1040 ? clamp((520 - height) / 115, 0, 1) * 10 : 0
    camera.fov = lerp(isPortrait ? 48 : 43, 51, overview)
    camera.position.set(
      lerp(focusX + 4.6, -0.4 - wideShortOffset, overview) + xParallax * 2.0,
      lerp(position.y + (isPortrait ? 13.6 : 15.6), 24.3, overview) + yParallax * 0.9,
      lerp(eye + position.z * 0.28, 73, overview),
    )
    aim.set(
      lerp(focusX, -1.45 - wideShortOffset, overview) + xParallax * 0.73,
      lerp(position.y + 2.95 + shortPortraitOffset, 5.7, overview) + yParallax * 0.38,
      lerp(position.z, -1.6, overview),
    )
    camera.lookAt(aim)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    sky.position.copy(camera.position)
    renderer.render(scene, camera)
    return sites.map(site => {
      projection.copy(site.anchor).project(camera)
      return {
        x: (projection.x + 1) * width * 0.5,
        y: (1 - projection.y) * height * 0.5,
        visible: projection.z >= -1 && projection.z <= 1,
      }
    })
  }

  function destroy({ contextLost = false } = {}) {
    // The browser has released GPU resources when the context is already lost.
    // Dispose normally otherwise, while this renderer still owns its handles.
    if (!contextLost) {
      const geometries = new Set()
      const materials = new Set()
      scene.traverse(object => {
        if (object.geometry) geometries.add(object.geometry)
        for (const material of [object.material].flat().filter(Boolean)) materials.add(material)
        if (object.isInstancedMesh) object.dispose()
      })
      geometries.forEach(geometry => geometry.dispose())
      materials.forEach(material => material.dispose())
    }
    scene.clear()
    renderer.dispose()
    if (!contextLost) renderer.forceContextLoss()
  }

  return { render, destroy }
}
