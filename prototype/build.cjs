const fs = require('node:fs')
process.chdir(__dirname)
const read = (file) => fs.readFileSync(file, 'utf8').trim()
const asset = (file, mime) =>
  'data:' + mime + ';base64,' + fs.readFileSync('assets/' + file).toString('base64')
const font = (region) => asset(`inter-${region}-wght-normal.woff2`, 'font/woff2')
const css = [read('design.css'), read('responsive.css')]
  .join('\n')
  .replace('@north', asset('north.webp', 'image/webp'))
  .replace('@latin', font('latin'))
  .replace('@cyrillic', font('cyrillic'))
const icons = JSON.parse(read('assets/icons.json'))
for (const name in icons) icons[name] = icons[name].replaceAll('"', "'")
const scripts = `(()=>{\nconst icons=${JSON.stringify(icons)}\n${read('dialogue.js')}\n${read('ui.js')}\n})()`
const licenses = ['Inter', 'Lucide'].map((name) => read(`assets/${name}-LICENSE.txt`)).join('\n')
const content =
  read('view.html') + `\n<style>${css}</style>\n<script>${scripts}</script>\n<!--\n${licenses}\n-->`
fs.writeFileSync(
  'Luma.html',
  `<!doctype html>
<html lang="ru"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Luma · Северный ветер</title>
<style>body{margin:0;background:#141416}</style>
</head><body>${content}</body></html>`,
)
if (process.argv[2]) {
  const preview = content
    .replace(/height:\s*100dvh;\s*min-height:\s*500px/, 'height:clamp(635px,67vw,760px);min-height:620px')
    .replace('<div id="luma"', '<div id="luma" style="border-radius:14px"')
    .replace('\n})()</script>', () => '\n' + read('preview.js') + '\n})()</script>')
  fs.writeFileSync(process.argv[2], preview)
}
