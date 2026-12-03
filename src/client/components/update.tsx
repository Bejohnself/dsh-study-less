/**
 * The update dialog behind the header arrow: check now, and say plainly what
 * npm answered. The check runs when the dialog opens because opening it is the
 * click that asks.
 */
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { PLUGIN_VERSION, isNewer } from '../../core/version.ts'
import { api } from '../api.ts'
import { Modal } from './ui.tsx'

const NPM_PAGE = 'https://www.npmjs.com/package/dsh-study-less'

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
  const [failed, setFailed] = useState(false)
  const [asked, setAsked] = useState(0)

  // `asked` only exists to rerun this on "再查一次".
  useEffect(() => {
    let alive = true
    setChecking(true)
    setFailed(false)
    void api<{ latest: string | null }>('/update?force=1')
      .then(value => {
        if (!alive) return
        setLatest(value.latest)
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
              打开 npm 页看更新说明
            </a>
          </>
        ) : (
          <span className="study-muted">已是最新（npm 上 v{latest}）。</span>
        )}
      </p>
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