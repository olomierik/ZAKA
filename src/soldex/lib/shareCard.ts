// The picture people share after SOL Finder pays out: 1200×630, drawn in the browser, so nothing is uploaded.
const W = 1200, H = 630

export async function foundCard(sol: string, usd: string | null): Promise<Blob> {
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
  say('I found this in my wallet', 72, 262, '500 44px', '#b3bacb')
  // The amount fills the width it has, however long it is.
  let size = 190
  do { g.font = `750 ${size}px Archivo, system-ui, sans-serif`; size -= 6 } while (g.measureText(`${sol} SOL`).width > W - 144 && size > 60)
  g.fillStyle = '#ffc53d'
  g.fillText(`${sol} SOL`, 72, 430)
  if (usd) say(`about ${usd}`, 76, 500, '500 40px', '#b3bacb')
  say('Check yours free at arcsense.site/claim', 72, 572, '600 34px', '#edf0f7')
  return await new Promise((done, fail) => c.toBlob(b => (b ? done(b) : fail(new Error('The picture couldn’t be made'))), 'image/png'))
}
