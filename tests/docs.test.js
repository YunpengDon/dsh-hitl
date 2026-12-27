import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Guards the two READMEs against the drift this repository keeps fixing by hand:
 * a broken language switch, a dead guide link, a dropped landing-page link, or
 * a local screenshot that sneaks back into the published package.
 *
 * The READMEs are intentionally short now; the deep reference material lives in
 * the docs guides linked from each language and checked here for existence.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const LANDING_PAGE = 'https://yunpengdon.github.io/dsh-hitl-landing/'

const READMES = [
  {
    language: 'en',
    file: 'README.md',
    other: 'README.zh.md',
    title: 'DeepSeek Harness Human Review',
    guides: ['docs/config.md', 'docs/advanced.md', 'docs/development.md'],
  },
  {
    language: 'zh',
    file: 'README.zh.md',
    other: 'README.md',
    title: 'DeepSeek Harness 人工审核',
    guides: ['docs/config.zh.md', 'docs/advanced.zh.md', 'docs/development.zh.md'],
  },
]

const read = relative => readFileSync(join(root, relative), 'utf8')

describe('docs: the English and Chinese READMEs', () => {
  it('starts with the public plugin title in each language', () => {
    for (const readme of READMES) {
      const first = read(readme.file).split('\n')[0]
      assert.equal(first, `# ${readme.title}`, `${readme.file} must start with its public title`)
    }
  })

  it('links each language to the other', () => {
    for (const readme of READMES) {
      const text = read(readme.file)
      assert.equal(text.includes(`](${readme.other})`), true, `${readme.file} must link to ${readme.other}`)
      assert.equal(existsSync(join(root, readme.other)), true, `${readme.other} must exist`)
      const header = text.split('\n').slice(0, 8).join('\n')
      assert.equal(header.includes(readme.other), true, `${readme.file} must offer the switch near the top`)
    }
  })

  it('sends the reader to the landing page instead of shipping screenshots', () => {
    const manifest = JSON.parse(read('package.json'))
    assert.equal(manifest.files.includes('docs'), false, 'screenshots must stay out of the tarball')
    for (const readme of READMES) {
      const text = read(readme.file)
      assert.equal(text.includes(LANDING_PAGE), true, `${readme.file} must link the landing page`)
      assert.equal(
        /!\[[^\]]*\]\(docs\//.test(text), false,
        `${readme.file} must not embed a local screenshot`,
      )
      const header = text.split('\n').slice(0, 8).join('\n')
      assert.equal(header.includes(LANDING_PAGE), true, `${readme.file} must offer the tour near the top`)
    }
  })

  it('keeps the detailed guides linked and present', () => {
    for (const readme of READMES) {
      const text = read(readme.file)
      for (const guide of readme.guides) {
        assert.equal(text.includes(guide), true, `${readme.file} must link ${guide}`)
        assert.equal(existsSync(join(root, guide)), true, `missing guide: ${guide}`)
      }
    }
  })

  it('publishes README.md and keeps the screenshot sources in the repository only', () => {
    const manifest = JSON.parse(read('package.json'))
    assert.equal(manifest.files.includes('README.md'), true, 'the English README must be published')
    assert.equal(manifest.files.includes('README.zh.md'), false, 'the Chinese README must stay out of the npm manifest so npm picks README.md')
    assert.equal(manifest.files.includes('docs'), false, 'screenshot sources must stay out of the tarball')
  })
})
