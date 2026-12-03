/**
 * The update dialog behind the header arrow: check now, say plainly what npm
 * answered, and list the release notes the reader has not seen yet.
 *
 * The notes come from the repo when npm is ahead (the Host fetches them with the
 * version check); the copy compiled in from CHANGELOG.md is the fallback for an
 * offline or blocked GitHub, so the dialog still says what this build changed.
 */
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import changelogText from '../../../CHANGELOG.md'
import { PLUGIN_VERSION, changelogSince, compareVersions, isNewer } from '../../core/version.ts'
import { api } from '../api.ts'
import { Markdown, Modal } from './ui.tsx'

const NPM_PAGE = 'https://www.npmjs.com/package/dsh-study-less'
const RELEASES = 'https://github.com/Bejohnself/dsh-study-less/releases'

export function UpdateDialog({
  onLatest,
  onClose,
}: {
  /** Tells the header arrow whether to keep its dot. */
  onLatest: (latest: string | null) => void
  onClose: () => void
}): ReactElement {
  const [checking, setChecking] = useState(true)
  const [latest, setLatest] = useState<string | null>(null)
  const [remoteNotes, setRemoteNotes] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [asked, setAsked] = useState(0)

  // `asked` only exists to rerun this on "再查一次".
  useEffect(() => {
    let alive = true
    setChecking(true)
    setFailed(false)
    void api<{ latest: string | null; notes: string | null }>('/update?force=1')
      .then(value => {
        if (!alive) return
        setLatest(value.latest)
        setRemoteNotes(value.notes ?? null)
        onLatest(value.latest !== null && isNewer(PLUGIN_VERSION, value.latest) ? value.latest : null)
      })
      .catch(() => {
        if (alive) setFailed(true)
      })
      .finally(() => {
        if (alive) setChecking(false)
      })
    return () => {
      alive = false
    }
  }, [asked, onLatest])

  const newer = latest !== null && isNewer(PLUGIN_VERSION, latest)
  // Entries at or after the installed version, capped at what npm publishes.
  const notes = changelogSince(remoteNotes ?? changelogText, PLUGIN_VERSION, { upTo: latest })
  const notesMissing = newer && remoteNotes === null
  return (
    <Modal title="检查更新" onClose={onClose}>
      <p className="study-muted">
        当前 v{PLUGIN_VERSION} · 一天会在后台自动查一次，这里点开就立刻问 npm。
      </p>
      <p className="study-update-line">
        {checking ? (
          '正在问 npm…'
        ) : failed ? (
          <span className="study-warn-text">没连上 npm，稍后再试。</span>
        ) : latest === null ? (
          <span className="study-muted">npm 没给出可用的版本号，稍后再试。</span>
        ) : newer ? (
          <>
            有新版本 v{latest}。
            <a href={`${NPM_PAGE}/v/${latest}`} target="_blank" rel="noreferrer">
              打开 npm 页
            </a>
            {notesMissing ? <span className="study-muted">（更新说明没取到，下面是当前版本的）</span> : null}
          </>
        ) : (
          <span className="study-muted">已是最新（npm 上 v{latest}）。</span>
        )}
      </p>
      {notes.entries.length === 0 ? null : (
        <div className="study-changelog">
          {notes.entries.map(entry => (
            <section
              // Versions this reader has not installed yet: the part worth reading.
              className={compareVersions(entry.version, PLUGIN_VERSION) === 1 ? 'study-changelog-entry is-new' : 'study-changelog-entry'}
              key={entry.version}
            >
              <h3>
                v{entry.version}
                {entry.date === '' ? null : <span className="study-muted">{entry.date}</span>}
              </h3>
              <Markdown className="study-changelog-body" source={entry.body} />
            </section>
          ))}
        </div>
      )}
      {notes.dropped === 0 ? null : (
        <p className="study-muted study-changelog-more">
          更早的 {notes.dropped} 个版本见{' '}
          <a href={RELEASES} target="_blank" rel="noreferrer">
            GitHub Releases
          </a>
          。
        </p>
      )}
      <div className="study-inline">
        <button type="button" className="study-ghost" disabled={checking} onClick={() => setAsked(value => value + 1)}>
          {checking ? '检查中…' : '再查一次'}
        </button>
        <a className="study-muted" href={NPM_PAGE} target="_blank" rel="noreferrer">
          打开 npm 包页
        </a>
      </div>
      <div className="study-modal-actions">
        <button type="button" className="study-primary study-primary-tight" onClick={onClose}>
          知道了
        </button>
      </div>
    </Modal>
  )
}