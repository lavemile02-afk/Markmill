import type { ComponentStatus } from '../../shared/types'
import { ThinkingOrb } from '../vendor/thinking-orbs/index.js'

// Install (or update) the engine a tool needs. Alternatives: other engines that can run the tool instead (audio: Parakeet).
export function SetupCard({ status, onInstall, alternatives = [] }: { status: ComponentStatus; onInstall: () => void; alternatives?: ComponentStatus[] }) {
  const p = status.progress
  return (
    <section className="card">
      <h2>{status.outdated ? 'Update' : 'Install'} the {status.name}</h2>
      {status.outdated ? (
        <p>This version of Markmill needs an update of the engine. It only downloads what changed, and keeps the models.</p>
      ) : (
        <p>
          Markmill runs everything on your computer. This first step downloads the engine and its models
          (about {(status.sizeMb / 1000).toFixed(1)} GB). Nothing else needs to be installed.
        </p>
      )}
      {typeof status.freeGb === 'number' && status.needGb !== undefined && !status.installed && (
        <p className={status.freeGb < status.needGb ? 'error small' : 'muted small'}>
          {status.freeGb < status.needGb
            ? `Not enough free space: about ${status.needGb.toFixed(0)} GB needed, ${status.freeGb.toFixed(1)} GB free. Free some space first.`
            : `About ${status.needGb.toFixed(0)} GB needed on disk; ${status.freeGb.toFixed(0)} GB free.`}
        </p>
      )}
      {status.installing && p ? (
        <>
          {/* No value while uv downloads: an animated bar instead of an empty one. */}
          {p.done > 0 ? <progress max={p.total} value={p.done} /> : <progress />}
          <p className="muted install-line">
            {/* Neutral orb while installing: downloads have no expected speed to judge. */}
            <span className="orb">
              <ThinkingOrb state="working" size={20} aria-label="Installing" />
            </span>
            {p.message}
          </p>
        </>
      ) : (
        <>
          {p?.message && <p className="error">{p.message}</p>}
          <button className="primary" onClick={onInstall}>{status.outdated ? 'Update' : 'Install'}</button>
        </>
      )}
      {alternatives.map((alt) => (
        <p key={alt.id} className="muted small">
          Or instead, a lighter engine (about {(alt.sizeMb / 1000).toFixed(1)} GB): {alt.description}{' '}
          {alt.installing ? <span>{alt.progress?.message ?? 'Installing…'}</span> : <button onClick={() => window.markmill.installComponent(alt.id)}>Install this one instead</button>}
        </p>
      ))}
    </section>
  )
}
