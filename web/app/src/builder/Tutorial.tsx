// The card of a tutorial. It lies over the drawing, top left.
import { useStore } from 'zustand'
import type { Tour } from './tour'

/** The class for a control: ringed while the open card is about it. */
export function useRing<Ring extends string>(tour: Tour<Ring>): (id: Ring) => string {
  const step = useStore(tour.store, (s) => s.step)
  return (id) => (step !== null && tour.cards[step].rings.includes(id) ? 'ringed' : '')
}

export default function Tutorial<Ring extends string>({ tour }: { tour: Tour<Ring> }) {
  const step = useStore(tour.store, (s) => s.step)
  if (step === null) return null
  const { title, text } = tour.cards[step]
  const last = step === tour.cards.length - 1
  const act = tour.store.getState()
  return (
    <section className="tutorial" aria-label="Tutorial" aria-live="polite">
      <div className="tutorial-head">
        <span className="builder-note">Tutorial, {step + 1} of {tour.cards.length}</span>
        <button type="button" title="Close the tutorial" aria-label="Close the tutorial" onClick={() => act.close()}>✕</button>
      </div>
      <h2>{title}</h2>
      <p>{text}</p>
      <div className="tutorial-foot">
        <button type="button" disabled={step === 0} onClick={() => act.back()}>Back</button>
        <button type="button" className="next" onClick={() => act.next()}>{last ? 'Done' : 'Next'}</button>
      </div>
    </section>
  )
}
