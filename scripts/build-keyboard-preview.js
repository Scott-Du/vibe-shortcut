// Run after vite build. An optional config path reproduces the current key sizes and punctuation.
const fs = require('node:fs');
const path = require('node:path');
const repo = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(repo, name), 'utf8');
const inlineScript = code => '<script>' + code.replace(/<\/script/gi, '<\\/script') + '</script>';
let html = read('dist/index.html');
const config = process.argv[2] && JSON.parse(fs.readFileSync(process.argv[2],'utf8').replace(/^\uFEFF/,''));
const appearance = config ? {window:config.window, punctuationItems:config.punctuationItems, buttons:config.buttons} : {};
const assetUri = name => 'data:image/png;base64,' + fs.readFileSync(path.join(repo,'assets',name)).toString('base64');
const source = html.match(/<script\b[^>]*src="([^"]+)"[^>]*><\/script>/)[1];
let code = read('dist/' + source);
code = code.replace(/vibe-asset:\/\/(voice-[\w-]+\.png)/g, (_,name) => assetUri(name));
html = html.replace(/<script\b[^>]*src="[^"]+"[^>]*><\/script>/,'')
  .replace(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/, (_,file) => '<style>'+read('dist/'+file)+'</style>')
  .replace('</body>', () => inlineScript('window.vibePreviewConfig=' + JSON.stringify(appearance)) + inlineScript(code) + '</body>');
const output = path.join(repo,'output','触摸键盘原型.html');
fs.mkdirSync(path.dirname(output), {recursive:true});
fs.writeFileSync(output,html);
console.log(output);
