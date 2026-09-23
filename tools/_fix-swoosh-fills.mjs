import fs from 'fs'

const path = new URL('../brand/dossier-swoosh.svg', import.meta.url)
let s = fs.readFileSync(path, 'utf8')
s = s.replace(/<defs><style>\.cls-1\{fill:#533afd;\}\.cls-2\{fill:#9181fe;\}\.cls-3\{fill:#b4a9fe;\}\.cls-4\{fill:#ddd8ff;\}<\/style><\/defs>/, '')
s = s.replace(/class="cls-1"/g, 'fill="#533AFD"')
s = s.replace(/class="cls-2"/g, 'fill="#9181FE"')
s = s.replace(/class="cls-3"/g, 'fill="#B4A9FE"')
s = s.replace(/class="cls-4"/g, 'fill="#DDD8FF"')
fs.writeFileSync(path, s)
console.log('ok', s.includes('fill="#533AFD"'), 'has-cls', s.includes('cls-'))
