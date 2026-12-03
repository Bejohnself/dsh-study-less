/**
 * Copy `CHANGELOG.md` into `package.json` under `dshStudy.changelog`.
 *
 * The update dialog needs notes for versions *newer* than the installed build,
 * which a bundled copy cannot have. npm's version manifest keeps custom fields
 * (verify: `curl https://registry.npmjs.org/dsh-study-less/latest` shows `dsh`),
 * so the notes ride along with the one request the Host already makes — no
 * second host to reach, no GitHub dependency.
 *
 * Run before publishing; `npm test` fails when the two disagree.
 */
import { readFile, writeFile } from 'node:fs/promises'

const root = new URL('..', import.meta.url)
const manifestUrl = new URL('package.json', root)
const changelog = (await readFile(new URL('CHANGELOG.md', root), 'utf8')).trim()
const manifest = JSON.parse(await readFile(manifestUrl, 'utf8'))

manifest.dshStudy = { ...manifest.dshStudy, changelog: `${changelog}\n` }
await writeFile(manifestUrl, `${JSON.stringify(manifest, null, 2)}\n`)
console.log(`changelog synced into package.json (${changelog.length} chars)`)