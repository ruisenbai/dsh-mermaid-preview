import assert from 'node:assert/strict'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { startServer } from '../bench/serve.mjs'

const playwrightPath = process.env.DSH_TEST_PLAYWRIGHT
const { chromium } = await import(playwrightPath ? pathToFileURL(playwrightPath).href : 'playwright')
const longLabel = '请核对当前企业提交的全部资料及每位受益人的最新审核结果 3'
const labels = '来自修改入口<br/>或查到同类企业详情？'
const decisions = [
  'flowchart TD', 'subgraph Audit["审核流程"]',
  `A{"${labels}"} -->|初审通过| C["${longLabel}"]`,
  'A --> B@{ shape: question, label: "继续？" }', 'B --> C', 'end',
  'classDef selected fill:#f4e7a7,stroke:#984318,color:#482012',
  'class A selected',
].join('\n')
const svgLabels = `---\nconfig:\n  htmlLabels: false\n---\n${decisions}`
const stacked = [
  'flowchart LR',
  'subgraph First["第一组 校验与写入"]', 'direction LR', 'F1[校验] --> F2[写入]', 'end',
  'subgraph Second["第二组 状态流转"]', 'direction LR', 'S1[待审核] --> S2[已通过]', 'S2 -->|回退| S2', 'end',
].join('\n')
const linked = `${stacked}\nF2 -->|开始审核| S1`
const chain = (direction, length) => `flowchart ${direction}\n${Array.from({ length }, (_, i) => `N${i}["审核步骤 ${i + 1}"]`).join(' --> ')}`
const multiline = [
  'flowchart LR',
  'A["回滚本次旧库写入<br/>新库未开始保存，返回错误"] -->',
  'B["无旧记录则新增<br/>有旧记录则备份并沿用旧认证编号<br/>升级同时清理个人审核信息和旧调查答案"]',
].join('\n')
const cardSvg = '.dsh-mermaid-canvas svg'

const testPage = `<!doctype html>
<meta charset="utf-8">
<style>
  body { margin: 0; font: 16px system-ui, sans-serif; }
  #shell { display: flex; }
  main { flex: 1; min-width: 0; height: calc(100vh - 12px); padding-inline: 24px;
    overflow-x: clip; overflow-y: auto; container-type: inline-size; --dsh-chat-content-width: 748px; }
  #column { width: 100%; max-width: var(--dsh-chat-content-width); margin: auto; }
  .md-code-block { overflow: hidden; background: #f5f5f5; border-radius: 12px; }
  aside { width: 300px; }
</style>
<div id="shell">
  <main data-conversation-scroll><article id="column"><p>正文宽度参照。</p><div id="fences"></div>
    <textarea aria-label="Paste here"></textarea><p id="after">流程图之后的正文。</p></article></main><aside hidden></aside>
</div>`

test('flowchart preview in the built client', { timeout: 80_000 }, async (t) => {
  const server = await startServer({ artifact: process.env.DSH_TEST_BASELINE })
  t.after(() => server.close())
  const browser = await chromium.launch({ executablePath: process.env.DSH_TEST_CHROMIUM || undefined })
  t.after(() => browser.close())

  const open = async (sources, options = {}) => {
    const context = await browser.newContext({
      viewport: { width: 1650, height: 900 }, reducedMotion: 'reduce',
      permissions: ['clipboard-read', 'clipboard-write'], ...options,
    })
    await context.route(`${server.url}/flowchart-check`, (route) => route.fulfill({
      contentType: 'text/html; charset=utf-8', body: testPage,
    }))
    const page = await context.newPage()
    await page.goto(`${server.url}/flowchart-check`)
    await page.addScriptTag({ url: `${server.url}/dist/client.mermaid.js` })
    await page.evaluate((diagrams) => {
      for (const [name, code] of Object.entries(diagrams)) {
        const block = document.createElement('div')
        block.id = name
        block.className = 'md-code-block'
        block.innerHTML = '<div><span data-code-block-banner>mermaid</span></div><div data-code-block-content><pre></pre></div>'
        block.querySelector('pre').textContent = code
        document.querySelector('#fences').append(block)
      }
      window.__ModuleLoader__ = { load: (module) => { window.preview = module.factory() } }
    }, sources)
    await page.addScriptTag({ url: `${server.url}/dist/client.js` })
    const start = () => page.evaluate(() => {
      const effects = []
      window.preview.apply({
        on() {},
        effect(install) { effects.push(install()) },
        get(name) {
          if (name !== 'theme') return undefined
          return { getTheme: () => ({ active: { colorScheme: document.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light' } }) }
        },
      })
      window.disposePreview = () => effects.reverse().forEach((dispose) => dispose?.())
    })
    const card = async (name) => {
      const block = page.locator(`#${name}`)
      await block.scrollIntoViewIfNeeded()
      await block.locator(cardSvg).waitFor()
      return block
    }
    return { context, page, start, card }
  }

  await t.test('decision geometry, Chinese labels and authored colors', async () => {
    const { context, page, start, card } = await open({ decisions })
    try {
      const expected = await page.evaluate(async (code) => {
        const { configForVariant } = await import('/src/theme.js')
        const host = document.createElement('div')
        document.body.append(host)
        const paint = (root) => Array.from(root.querySelectorAll('.node'), (node) => {
          const shape = node.querySelector(':scope > .label-container')
          const { fill, stroke } = getComputedStyle(shape)
          return [node.querySelector('.nodeLabel').textContent, { fill, stroke }]
        })
        const palettes = {}
        for (const scheme of ['light', 'dark']) {
          window.mermaid.initialize({ ...configForVariant(scheme, 'radix'), startOnLoad: false, securityLevel: 'strict' })
          host.innerHTML = (await window.mermaid.render(`stock-${scheme}`, code)).svg
          palettes[scheme] = Object.fromEntries(paint(host))
        }
        host.remove()
        return palettes
      }, decisions)
      await start()
      const block = await card('decisions')
      const read = () => block.locator(cardSvg).evaluate((svg) =>
        Array.from(svg.querySelectorAll('.node'), (node) => {
          const shape = node.querySelector(':scope > .label-container')
          const label = node.querySelector('.nodeLabel')
          const { fill, stroke, rx, strokeDasharray } = getComputedStyle(shape)
          return {
            text: label.textContent, shape: shape.localName, fill, stroke, rx, dash: strokeDasharray,
            width: label.closest('div').style.maxWidth, breaks: label.querySelectorAll('br').length,
          }
        }))
      for (const scheme of ['light', 'dark']) {
        if (scheme === 'dark') {
          const previousId = await block.locator(cardSvg).getAttribute('id')
          await page.evaluate(() => document.body.setAttribute('data-ds-dark-theme', ''))
          await page.waitForFunction(({ id, selector }) => document.querySelector(selector)?.id !== id,
            { id: previousId, selector: `#decisions ${cardSvg}` })
        }
        const nodes = await read()
        assert.equal(nodes.length, 3)
        for (const node of nodes) {
          assert.deepEqual({ fill: node.fill, stroke: node.stroke }, expected[scheme][node.text])
          assert.equal(node.width, '272px')
        }
        const questions = nodes.filter((node) => node.text !== longLabel)
        assert.equal(questions.length, 2)
        assert.equal(questions.find((node) => node.text.startsWith('来自修改入口')).breaks, 1)
        for (const question of questions) assert.deepEqual([question.shape, question.rx, question.dash], ['rect', '14px', '2px, 3px'])
      }
    } finally { await context.close() }
  })

  await t.test('Original blue uses the original flowchart colors and remembers the selected palette', async () => {
    const flow = [
      'graph TD', 'subgraph Audit["审核流程"]', 'A["普通步骤"] -->|继续| B{"判断节点"}',
      'B --> C["自定义步骤"]', 'B --> D{"自定义判断"}', 'D --> E["另一普通步骤"]', 'end',
      'classDef marked fill:#f4e7a7,stroke:#984318,color:#482012', 'class C,D marked',
      'linkStyle 1 stroke:#d02462',
    ].join('\n')
    const { context, page, start, card } = await open({
      original: flow,
      originalSvg: `---\nconfig:\n  htmlLabels: false\n---\n${flow}`,
      sequence: 'sequenceDiagram\nparticipant A\nparticipant B\nA->>B: 继续',
    })
    try {
      const expected = {
        light: {
          step: ['#e5f1fb', '#7396af', '#173951'], decision: ['#eaf4fc', '#587c97', '#193f5b'],
          group: ['#f7f9fb', '#a4b5c3', '#344d60'], edgeLabel: ['#f1f7fc', '#173951'], link: '#5e7383',
        },
        dark: {
          step: ['#163b56', '#678ca5', '#e2f1fc'], decision: ['#001620', '#20405f', '#98cdff'],
          group: ['#282f36', '#556875', '#d6e4ee'], edgeLabel: ['#102938', '#e2f1fc'], link: '#a0b3c0',
        },
      }
      const read = svg => svg.evaluate(root => {
        const color = (element, property) => getComputedStyle(element)[property].replace(
          /^rgb\((\d+), (\d+), (\d+)\)$/, (_, ...values) =>
            `#${values.slice(0, 3).map(value => Number(value).toString(16).padStart(2, '0')).join('')}`,
        )
        const labelColor = label => color(label, label.localName === 'text' ? 'fill' : 'color')
        const paint = (shape, label) => [color(shape, 'fill'), color(shape, 'stroke'), labelColor(label)]
        const node = id => root.querySelector(`g.node[id*="flowchart-${id}-"]`)
        const nodeColors = id => paint(node(id).querySelector(':scope > .label-container'), node(id).querySelector('foreignObject p, text'))
        const decision = node('B').querySelector(':scope > rect.label-container')
        const edge = Array.from(root.querySelectorAll('g.edgeLabel')).find(label => label.textContent.includes('继续'))
        const edgeLabel = edge.querySelector('rect.background, p')
        return {
          step: nodeColors('A'), otherStep: nodeColors('E'), decision: nodeColors('B'),
          authoredStep: nodeColors('C'), authoredDecision: nodeColors('D'),
          stepRadius: getComputedStyle(node('A').querySelector(':scope > rect.label-container')).rx,
          decisionRadius: getComputedStyle(decision).rx,
          dash: getComputedStyle(decision).strokeDasharray,
          group: paint(root.querySelector('.cluster rect'), root.querySelector('.cluster-label :is(foreignObject p, text)')),
          link: color(root.querySelector('path[data-id="L_A_B_0"]'), 'stroke'),
          authoredLink: color(root.querySelector('path[data-id="L_B_C_0"]'), 'stroke'),
          marker: color(root.querySelector('marker'), 'fill'),
          edgeLabel: [color(edgeLabel, edgeLabel.localName === 'rect' ? 'fill' : 'backgroundColor'), labelColor(edge.querySelector('p, text'))],
        }
      })
      const assertPaint = async (svg, { step, decision, group, edgeLabel, link }) => {
        const authored = ['#f4e7a7', '#984318', '#482012']
        assert.deepEqual(await read(svg), {
          step, otherStep: step, decision, authoredStep: authored, authoredDecision: authored,
          stepRadius: '8px', decisionRadius: '14px', dash: '2px, 3px',
          group, link, authoredLink: '#d02462', marker: link, edgeLabel,
        })
      }
      const waitForPaint = (name, fill) => page.waitForFunction(({ selector, fill }) => {
        const shape = document.querySelector(selector)
        return shape !== null && getComputedStyle(shape).fill === fill
      }, {
        selector: `#${name} ${cardSvg} g.node[id*="flowchart-A-"] > .label-container`,
        fill: `rgb(${fill.slice(1).match(/../g).map(value => parseInt(value, 16)).join(', ')})`,
      })
      await start()
      const sequence = await card('sequence')
      const actorFill = () => sequence.locator(`${cardSvg} rect.actor`).first().evaluate(rect => getComputedStyle(rect).fill)
      const initialActorFill = await actorFill()
      const block = await card('original')
      const menuButton = block.locator('[data-dsh-mermaid-tool=theme]')
      await menuButton.click()
      const choice = page.getByRole('menuitemradio', { name: 'Original blue', exact: true })
      await choice.click()
      assert.equal(await page.evaluate(() => localStorage.getItem('dsh-mermaid-preview:theme')), 'original-blue')
      for (const scheme of ['light', 'dark']) {
        if (scheme === 'dark') await page.evaluate(() => document.body.setAttribute('data-ds-dark-theme', ''))
        for (const name of ['original', 'originalSvg']) {
          const chart = await card(name)
          await waitForPaint(name, expected[scheme].step[0])
          await assertPaint(chart.locator(cardSvg), expected[scheme])
        }
        await menuButton.scrollIntoViewIfNeeded()
        await block.getByRole('button', { name: 'Zoom', exact: true }).click()
        await assertPaint(page.locator('[data-dsh-mermaid-zoom] .dsh-mermaid-zoom-paper > svg'), expected[scheme])
        await page.keyboard.press('Escape')
        if (scheme === 'light') {
          const currentSequence = await card('sequence')
          await currentSequence.locator(cardSvg).waitFor()
          assert.equal(await actorFill(), initialActorFill)
        }
      }
      await page.evaluate(() => window.disposePreview())
      await start()
      await card('original')
      await waitForPaint('original', expected.dark.step[0])
      await menuButton.click()
      assert.equal(await choice.getAttribute('aria-checked'), 'true')
      await page.getByRole('menuitemradio', { name: 'Radix Colors', exact: true }).click()
      assert.equal(await page.evaluate(() => localStorage.getItem('dsh-mermaid-preview:theme')), 'radix')
    } finally { await context.close() }
  })

  await t.test('independent flows stack and links and self-loops remain', async () => {
    const { context, start, card } = await open({ stacked, linked })
    try {
      await start()
      const read = async (name) => (await card(name)).locator(cardSvg).evaluate((svg) => ({
        groups: Object.fromEntries(Array.from(svg.querySelectorAll('.cluster'), (group) => {
          const b = group.getBoundingClientRect()
          return [group.id.split('-').at(-1), { top: b.top, bottom: b.bottom, mid: (b.left + b.right) / 2 }]
        })),
        links: Array.from(svg.querySelectorAll('path.flowchart-link[data-id]'), (path) => path.dataset.id).sort(),
      }))
      const separate = await read('stacked')
      assert.ok(separate.groups.First.bottom < separate.groups.Second.top)
      assert.ok(Math.abs(separate.groups.First.mid - separate.groups.Second.mid) < 2)
      assert.deepEqual(separate.links, ['L_F1_F2_0', 'L_S1_S2_0', 'L_S2_S2_0'])
      const together = await read('linked')
      assert.ok(together.groups.First.bottom > together.groups.Second.top)
      assert.deepEqual(together.links, ['L_F1_F2_0', 'L_F2_S1_0', 'L_S1_S2_0', 'L_S2_S2_0'])
    } finally { await context.close() }
  })

  await t.test('flowcharts keep the width cap and restore the saved layout choice', async () => {
    const wide = chain('LR', 16)
    const { context, page, start, card } = await open({ wide, tall: chain('TD', 22), other: 'sequenceDiagram\nA->>B: Review' })
    try {
      await start()
      const block = await card('wide')
      const source = block.locator('[data-code-block-content] pre')
      assert.equal(await source.textContent(), wide)
      assert.equal(await source.isVisible(), false)
      const measure = () => block.evaluate((element) => {
        const column = document.querySelector('#column').getBoundingClientRect()
        const card = element.getBoundingClientRect()
        const chat = document.querySelector('main')
        const maxWidth = document.createElement('span')
        maxWidth.style.cssText = 'position:absolute;visibility:hidden;width:10ic'
        element.append(maxWidth)
        const cap = maxWidth.getBoundingClientRect().width
        maxWidth.remove()
        return { left: column.left - card.left, right: card.right - column.right, cap,
          startGutter: card.left - chat.getBoundingClientRect().left, endGutter: chat.getBoundingClientRect().right - card.right,
          overflow: chat.scrollWidth - chat.clientWidth }
      })
      const check = (n, min, max) => {
        assert.ok(n.left >= min && n.right >= min && n.left <= max && n.right <= max, JSON.stringify(n))
        assert.ok(Math.abs(n.left - n.right) < 1)
        assert.ok(n.startGutter >= 24 && n.endGutter >= 24)
        assert.equal(n.overflow, 0)
      }
      const ample = await measure()
      check(ample, ample.cap - 1, ample.cap + 1)
      await page.setViewportSize({ width: 1180, height: 900 })
      await page.locator('aside').evaluate((aside) => { aside.hidden = false })
      check(await measure(), 15, ample.cap - 20)
      await page.setViewportSize({ width: 390, height: 844 })
      await page.locator('aside').evaluate((aside) => { aside.hidden = true })
      check(await measure(), 0, 1)
      await block.getByRole('button', { name: 'Show source' }).click()
      assert.equal(await source.innerText(), wide)
      await block.getByRole('button', { name: 'Show diagram' }).click()

      const tallCard = await card('tall')
      const layout = tallCard.locator('[data-dsh-mermaid-tool="layout"]')
      const tall = tallCard.locator('.dsh-mermaid-canvas')
      assert.equal(await layout.isVisible(), true)
      assert.equal(await tall.locator('svg .node').count(), 22)
      assert.equal(await layout.getAttribute('aria-pressed'), 'true')
      assert.ok(await tall.evaluate((canvas) => canvas.clientHeight < window.innerHeight && canvas.scrollHeight > canvas.clientHeight))
      assert.ok(await tall.evaluate((canvas) => {
        canvas.scrollTop = canvas.scrollHeight
        const last = Array.from(canvas.querySelectorAll('svg .node')).find((node) => node.textContent.includes('审核步骤 22'))
        return Boolean(last) && last.getBoundingClientRect().bottom <= canvas.getBoundingClientRect().bottom
      }))
      await layout.click()
      assert.equal(await layout.getAttribute('aria-pressed'), 'false')
      assert.ok(await tall.evaluate((canvas) => canvas.clientHeight > window.innerHeight && canvas.scrollHeight === canvas.clientHeight))
      await page.locator('#after').scrollIntoViewIfNeeded()
      assert.ok(await page.locator('#after').isVisible())
      const other = await card('other')
      assert.equal(await other.locator('[data-dsh-mermaid-tool="layout"]').isVisible(), true)
      await page.evaluate(() => window.disposePreview())
      assert.equal(await page.locator('[data-dsh-mermaid-reading-flow], [data-dsh-mermaid-holder]').count(), 0)
      assert.equal(await source.isVisible(), true)
      await start()
      await card('tall')
      assert.equal(await layout.getAttribute('aria-pressed'), 'false')
      await layout.click()
      assert.equal(await page.evaluate(() => localStorage.getItem('dsh-mermaid-preview:fit-mode')), 'scroll')
      assert.ok(await tall.evaluate((canvas) => canvas.scrollHeight > canvas.clientHeight))
    } finally { await context.close() }
  })

  await t.test('multiline labels keep their right and bottom strokes at fractional scales', async () => {
    const { context, page, start, card } = await open({ multiline }, {
      viewport: { width: 1410, height: 860 }, deviceScaleFactor: 1.1,
    })
    try {
      await start()
      const block = await card('multiline')
      const inline = block.locator(cardSvg)
      const viewer = page.locator('[data-dsh-mermaid-zoom] > .dsh-mermaid-zoom-stage svg')
      const inspect = async (root) => {
        const nodes = root.locator('.node')
        assert.equal(await nodes.count(), 2)
        for (const node of await nodes.all()) {
          const label = node.locator('foreignObject')
          const baseline = await node.screenshot({ animations: 'disabled' })
          const size = await label.evaluate((viewport) => {
            const original = { width: viewport.getAttribute('width'), height: viewport.getAttribute('height') }
            // Simulate the HTML viewport rounding inward without moving the label.
            viewport.width.baseVal.value -= 6
            viewport.height.baseVal.value -= 6
            return original
          })
          const reduced = await node.screenshot({ animations: 'disabled' })
          assert.ok(reduced.equals(baseline), 'The box clipped ink at its right or bottom edge')
          await label.evaluate((viewport, original) => {
            viewport.setAttribute('width', original.width)
            viewport.setAttribute('height', original.height)
          }, size)
        }
      }
      await inspect(inline)
      await block.getByRole('button', { name: 'Zoom', exact: true }).click()
      await inspect(viewer)
    } finally { await context.close() }
  })

  await t.test('two- and three-line labels stay centered in the card and viewer', async () => {
    const contrast = `${multiline}\nclassDef ink fill:#381e29,stroke:#994559,color:#fff\nclass A,B ink`
    const { context, page, start, card } = await open({ multiline: contrast }, {
      viewport: { width: 1410, height: 860 }, deviceScaleFactor: 1.1,
    })
    try {
      await page.evaluate(() => document.body.setAttribute('data-ds-dark-theme', ''))
      await start()
      const block = await card('multiline')
      const inline = block.locator(cardSvg)
      const layout = block.locator('[data-dsh-mermaid-tool=layout]')
      const measure = () => inline.evaluate((svg) => ({
        layoutWidth: parseFloat(getComputedStyle(svg).width),
        naturalWidth: svg.viewBox.baseVal.width,
        visibleWidth: svg.getBoundingClientRect().width,
      }))
      const center = async (svg) => {
        const nodes = await svg.locator('g.node').all()
        assert.equal(nodes.length, 2)
        for (const node of nodes) {
          const screenshot = await node.screenshot({ animations: 'disabled' })
          const gaps = await page.evaluate(async (base64) => {
            const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
            const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
            const { width, height } = img
            const canvas = new OffscreenCanvas(width, height)
            const context = canvas.getContext('2d')
            context.drawImage(img, 0, 0)
            img.close()
            const { data } = context.getImageData(0, 0, width, height)
            const rows = []
            for (let y = 2; y < height - 2; y++) {
              let ink = 0
              for (let x = Math.ceil(width * 0.12); x < Math.floor(width * 0.88); x++) {
                const pixel = 4 * (y * width + x)
                if (Math.min(data[pixel], data[pixel + 1], data[pixel + 2]) >= 150) ink++
              }
              if (ink >= 3) rows.push(y)
            }
            return rows.length ? [rows[0], height - 1 - rows.at(-1)] : null
          }, screenshot.toString('base64'))
          assert.ok(gaps?.every((gap) => gap > 2) && Math.abs(gaps[0] - gaps[1]) <= 4,
            `Expected balanced text padding, got ${JSON.stringify(gaps)}`)
        }
      }
      const wide = await measure()
      assert.ok(Math.abs(wide.layoutWidth - wide.naturalWidth) < 1 && wide.visibleWidth > wide.naturalWidth + 8,
        JSON.stringify(wide))
      await center(inline)
      await page.setViewportSize({ width: 390, height: 844 })
      await page.waitForFunction((selector) => {
        const svg = document.querySelector(selector)
        return svg.getBoundingClientRect().width <= svg.closest('.dsh-mermaid-canvas').clientWidth + 1
      }, `#multiline ${cardSvg}`)
      const narrow = await measure()
      assert.ok(Math.abs(narrow.layoutWidth - narrow.naturalWidth) < 1 && narrow.visibleWidth < narrow.naturalWidth * 0.75,
        JSON.stringify(narrow))
      assert.equal(await layout.getAttribute('aria-pressed'), 'true')
      await center(inline)
      await layout.click()
      assert.equal(await layout.getAttribute('aria-pressed'), 'false')
      await center(inline)
      await page.setViewportSize({ width: 1410, height: 860 })
      await block.getByRole('button', { name: 'Zoom', exact: true }).click()
      await center(page.locator('[data-dsh-mermaid-zoom] .dsh-mermaid-zoom-paper > svg'))
    } finally { await context.close() }
  })

  await t.test('conversation typography keeps its own spacing while flowchart labels keep their measured fonts', async () => {
    const draft = 'C["按用户和地区保存<br/>大陆 type=0，香港 type=2<br/>升级草稿单独放在 enterpriseUpgradeDraft 字段"] --> D["进入提交前校验"]'
    const { context, page, start, card } = await open({ multiline: `${multiline}\n${draft}` })
    try {
      await page.addStyleTag({ content: `
        :root[data-chat-font] [data-chat-flow-key] {
          line-height: var(--chat-leading);
          letter-spacing: var(--chat-tracking);
          font-weight: var(--chat-weight);
          font-style: var(--chat-style);
        }
        :root[data-chat-font] [data-chat-flow-key] :is(p, li, td, th, blockquote, dd, dt, h1, h2, h3, h4, h5, h6) {
          line-height: var(--chat-leading) !important;
          letter-spacing: var(--chat-tracking) !important;
          font-weight: var(--chat-weight) !important;
          font-style: var(--chat-style) !important;
        }
      ` })
      const setTypography = (values) => page.evaluate((values) => {
        document.querySelector('#column').setAttribute('data-chat-flow-key', 'fixture')
        const root = document.documentElement
        root.setAttribute('data-chat-font', '')
        for (const [name, value] of Object.entries(values)) root.style.setProperty(`--chat-${name}`, value)
      }, values)
      const prose = page.getByText('正文宽度参照。', { exact: true })
      const proseSpacing = () => prose.evaluate((p) => {
        const css = getComputedStyle(p)
        return [css.lineHeight, css.letterSpacing, css.fontWeight, css.fontStyle]
      })
      await setTypography({ leading: 1.85, tracking: '0.01em', weight: 400, style: 'normal' })
      assert.deepEqual(await proseSpacing(), ['29.6px', '0.16px', '400', 'normal'])
      await start()
      const block = await card('multiline')
      const inline = block.locator(cardSvg)
      const inspect = (svg) => svg.evaluate((drawing) => Array.from(drawing.querySelectorAll('.node'), (node) => {
        const text = node.querySelector('foreignObject p')
        const css = getComputedStyle(text)
        const shape = node.querySelector('.label-container').getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(text)
        const ink = range.getBoundingClientRect()
        const { a, d } = drawing.getScreenCTM()
        return {
          name: text.textContent,
          font: [css.fontFamily, css.fontSize, css.lineHeight, css.letterSpacing, css.fontWeight, css.fontStyle],
          top: (ink.top - shape.top) / d,
          bottom: (shape.bottom - ink.bottom) / d,
          right: (shape.right - ink.right) / a,
        }
      }))
      await block.getByRole('button', { name: 'Zoom', exact: true }).click()
      const expected = await inspect(page.locator('[data-dsh-mermaid-zoom] .dsh-mermaid-zoom-paper > svg'))
      assert.equal(expected.length, 4)
      await page.keyboard.press('Escape')
      const compare = async () => {
        const actual = await inspect(inline)
        assert.deepEqual(actual.map(({ name, font }) => [name, font]), expected.map(({ name, font }) => [name, font]))
        for (const { name, top, bottom, right } of actual) {
          assert.ok(Math.abs(top - bottom) < 2 && bottom >= 5 && right >= 5,
            JSON.stringify({ name, top, bottom, right }))
        }
      }
      await compare()
      await setTypography({ leading: 2.2, tracking: '0.06em', weight: 600, style: 'italic' })
      assert.deepEqual(await proseSpacing(), ['35.2px', '0.96px', '600', 'italic'])
      await compare()
    } finally { await context.close() }
  })

  await t.test('left dragging selects and copies part of a label in chat and in the viewer', async () => {
    const { context, page, start, card } = await open({ decisions, svgLabels })
    try {
      await start()
      const viewer = page.locator('[data-dsh-mermaid-zoom]')
      const node = ['.node .label', '来自修改入口', 2, 4]
      const labels = [node, ['g.edgeLabel .label', '初审通过', 1, 3], ['.cluster-label', '审核流程', 1, 3]]
      const dragAndCopy = async (surface, [selector, text, start, end]) => {
        const label = surface.locator(selector).filter({ hasText: text }).first()
        const points = await label.evaluate((element, { text, start, end }) => {
          const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
          while (walker.nextNode()) {
            const node = walker.currentNode
            const offset = node.data.indexOf(text)
            if (offset < 0) continue
            const point = (index, trailing) => {
              const range = document.createRange()
              range.setStart(node, offset + index)
              range.setEnd(node, offset + index + 1)
              const glyph = range.getBoundingClientRect()
              return [glyph.left + glyph.width * (trailing ? 0.8 : 0.2), glyph.top + glyph.height / 2]
            }
            return [point(start, false), point(end - 1, true)]
          }
          throw new Error(`Label ${text} is missing its text node`)
        }, { text, start, end })
        await page.evaluate(() => navigator.clipboard.writeText(''))
        await page.mouse.move(...points[0])
        await page.mouse.down()
        await page.mouse.move(...points[1], { steps: 6 })
        await page.mouse.up()
        const expected = text.slice(start, end)
        assert.equal(await page.evaluate(() => window.getSelection().toString()), expected)
        await page.keyboard.press('Control+c')
        await page.waitForFunction(value => navigator.clipboard.readText().then(text => text === value), expected)
      }
      for (const [name, targets] of [['decisions', labels], ['svgLabels', [node]]]) {
        const block = await card(name)
        const canvas = block.locator('.dsh-mermaid-canvas')
        for (const target of targets) await dragAndCopy(canvas, target)
        assert.equal(await viewer.isVisible(), false)

        await canvas.click({ position: { x: 10, y: 10 } })
        await viewer.waitFor()
        const pan = viewer.locator('.dsh-mermaid-zoom-pan')
        const position = await pan.evaluate(element => element.style.transform)
        for (const target of targets) await dragAndCopy(viewer, target)
        assert.equal(await pan.evaluate(element => element.style.transform), position)
        await page.keyboard.press('Escape')
      }
    } finally { await context.close() }
  })

  await t.test('expand, zoom while holding the left button, pan, and copy a whole label', async () => {
    const { context, page, start, card } = await open({ decisions, svgLabels })
    try {
      await start()
      const viewer = page.locator('[data-dsh-mermaid-zoom]')
      for (const name of ['decisions', 'svgLabels']) {
        await page.evaluate(() => navigator.clipboard.writeText(''))
        const block = await card(name)
        await block.getByRole('button', { name: 'Zoom', exact: true }).click()
        const node = viewer.locator('.node .label').filter({ hasText: '来自修改入口' }).locator('foreignObject, text')
        await node.dblclick()
        await page.mouse.click((await node.boundingBox()).x + 12, (await node.boundingBox()).y + 12, { button: 'right' })
        await page.keyboard.press('Control+c')
        const fromClipboard = () => page.evaluate(() => navigator.clipboard.readText())
        await page.waitForFunction((value) => navigator.clipboard.readText().then((text) => text === value),
          '来自修改入口\n或查到同类企业详情？')
        if (name === 'decisions') {
          for (const [selector, text] of [['g.edgeLabel foreignObject', '初审通过'], ['.cluster-label foreignObject', '审核流程']]) {
            await viewer.locator(selector).filter({ hasText: text }).dblclick()
            await page.keyboard.press('Control+c')
            assert.equal(await fromClipboard(), text)
          }
        }
        await page.keyboard.press('Escape')
        await page.getByRole('textbox', { name: 'Paste here' }).fill('')
        await page.keyboard.press('Control+v')
        assert.equal(await page.getByRole('textbox').inputValue(), await fromClipboard())
      }
      const block = await card('decisions')
      const zoom = block.getByRole('button', { name: 'Zoom', exact: true })
      await zoom.click()
      const pan = viewer.locator('.dsh-mermaid-zoom-pan')
      const point = (await pan.boundingBox())
      const transform = () => pan.evaluate((element) => new DOMMatrix(getComputedStyle(element).transform).toJSON())
      const initial = await transform()
      await page.mouse.move(point.x + point.width / 2, point.y + point.height / 2)
      await page.mouse.down()
      await page.mouse.wheel(0, -640)
      await page.waitForFunction((scale) => new DOMMatrix(getComputedStyle(document.querySelector('.dsh-mermaid-zoom-pan')).transform).a > scale, initial.a)
      const scaled = await transform()
      await page.mouse.move(point.x + point.width / 2 + 60, point.y + point.height / 2 + 50, { steps: 5 })
      await page.mouse.up()
      const shifted = await transform()
      assert.equal(shifted.a, scaled.a)
      assert.ok(Math.abs(shifted.f - scaled.f) > 20)
      await page.keyboard.press('Escape')
      assert.equal(await zoom.evaluate((button) => button === document.activeElement), true)
    } finally { await context.close() }
  })
})
