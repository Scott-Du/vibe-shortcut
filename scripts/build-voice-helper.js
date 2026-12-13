const { execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

function buildVoiceHelper() {
  const root = path.resolve(__dirname, '..');
  const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  fs.mkdirSync(path.join(root, 'out'), { recursive: true });
  execFileSync(compiler, ['/nologo', '/codepage:65001', '/target:winexe', '/platform:x64', '/optimize+',
    '/out:' + path.join('out','VibeDoubao.exe'), path.join('electron','doubao-toolbar.cs'), path.join('electron','doubao-helper.cs')],
    { cwd: root, windowsHide: true, stdio: 'inherit' });
}
module.exports = buildVoiceHelper;
if (require.main === module) buildVoiceHelper();
