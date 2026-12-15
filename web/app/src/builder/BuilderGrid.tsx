// Rhino's construction grid for the builder: 1 mm minor lines, 10 mm major
// lines, through negative coordinates too. The viewer keeps its 10 mm bed grid.
const FROM = -100
const SIZE = 480

export default function BuilderGrid() {
  const centre = FROM + SIZE / 2
  return (
    <group rotation={[Math.PI / 2, 0, 0]} position={[centre, centre, -0.02]}>
      <gridHelper args={[SIZE, SIZE, '#30333a', '#30333a']} raycast={() => undefined} />
      <gridHelper args={[SIZE, SIZE / 10, '#4a4e57', '#4a4e57']} position={[0, 0.01, 0]} raycast={() => undefined} />
    </group>
  )
}
