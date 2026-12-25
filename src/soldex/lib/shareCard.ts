// The pictures people share, after SOL Finder pays out or from a tournament: 1200×630, drawn in the browser, so nothing is uploaded.
const W = 1200, H = 630

/** A blank card with SOLSENSE's name on it. */
async function blank() {
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  const mark = new Image()
  mark.src = '/solsense-512.png'
  await Promise.all([mark.decode().catch(() => {}), document.fonts.load('700 100px Archivo').catch(() => {})])
  g.fillStyle = '#0b0d14'
  g.fillRect(0, 0, W, H)
  if (mark.naturalWidth) g.drawImage(mark, 72, 64, 72, 72)
  const say = (text: string, x: number, y: number, font: string, color: string) => { g.font = `${font} Archivo, system-ui, sans-serif`; g.fillStyle = color; g.fillText(text, x, y) }
  say('SOLSENSE', 162, 115, '700 40px', '#edf0f7')
  return { c, g, say }
}
const png = (c: HTMLCanvasElement) => new Promise<Blob>((done, fail) => c.toBlob(b => (b ? done(b) : fail(new Error('The picture couldn’t be made'))), 'image/png'))

/** An agent's face, whose colours come from the page's styles, as a picture that stands by itself. */
async function drawn(svg: string): Promise<HTMLImageElement | null> {
  const bot = /--bot:\s*(#[0-9a-f]{6})/i.exec(svg)?.[1] ?? '#5bb8ff'
  const css = getComputedStyle(document.documentElement)
  const alone = svg.replace(/var\((--[a-z0-9-]+)\)/g, (_, name: string) => (name === '--bot' ? bot : css.getPropertyValue(name).trim() || '#343c52')).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')
  const img = new Image()
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(alone)}`
  return await img.decode().then(() => img, () => null)
}

export async function agentCard(a: { name: string; face: string; percent: string; up: boolean | null; facts: string; days: string; luck: string | null }): Promise<Blob> {
  const { c, g, say } = await blank()
  const face = a.face ? await drawn(a.face) : null
  if (face) g.drawImage(face, 836, 150, 300, 300)
  const wide = face ? 740 : W - 144
  const fit = (text: string, y: number, weight: number, size: number, color: string) => {
    let s = size
    do { g.font = `${weight} ${s}px Archivo, system-ui, sans-serif`; s -= 4 } while (g.measureText(text).width > wide && s > 24)
    g.fillStyle = color
    g.fillText(text, 72, y)
  }
  say(`Agent tournament, ${a.days}`, 72, 198, '500 32px', '#b3bacb')
  fit(a.name, 270, 700, 64, '#edf0f7')
  fit(a.percent, 420, 750, 150, a.up === null ? '#edf0f7' : a.up ? '#2fd08a' : '#ff5a6a')
  fit(a.facts, 480, 600, 34, '#edf0f7')
  if (a.luck) say(`Buying at random: ${a.luck}`, 72, 526, '500 30px', '#b3bacb')
  g.fillStyle = '#222838'
  g.fillRect(72, 552, W - 144, 2)
  say('arcsense.site/agents/tournament', 72, 596, '600 28px', '#ffc53d')
  g.font = '500 28px Archivo, system-ui, sans-serif'
  g.fillStyle = '#b3bacb'
  const small = 'Pretend money, real prices'
  g.fillText(small, W - 72 - g.measureText(small).width, 596)
  return await png(c)
}

export async function foundCard(sol: string, usd: string | null): Promise<Blob> {
  const { c, g, say } = await blank()
  say('I found this in my wallet', 72, 262, '500 44px', '#b3bacb')
  // The amount fills the width it has, however long it is.
  let size = 190
  do { g.font = `750 ${size}px Archivo, system-ui, sans-serif`; size -= 6 } while (g.measureText(`${sol} SOL`).width > W - 144 && size > 60)
  g.fillStyle = '#ffc53d'
  g.fillText(`${sol} SOL`, 72, 430)
  if (usd) say(`about ${usd}`, 76, 500, '500 40px', '#b3bacb')
  say('Check yours at arcsense.site/claim', 72, 572, '600 34px', '#edf0f7')
  return await png(c)
}
