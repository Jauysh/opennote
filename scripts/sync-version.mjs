import fs from 'node:fs';

const cliVersion = process.argv[2]?.trim().replace(/^v/, '');

if (cliVersion) {
  if (!/^\d+\.\d+\.\d+$/.test(cliVersion)) {
    console.error(`Invalid semver "${cliVersion}". Expected X.Y.Z (e.g. 1.0.2).`);
    process.exit(1);
  }

  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  pkg.version = cliVersion;
  fs.writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n', 'utf8');

  const tauriConf = JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json', 'utf8'));
  tauriConf.version = cliVersion;
  fs.writeFileSync('src-tauri/tauri.conf.json', JSON.stringify(tauriConf, null, 2) + '\n', 'utf8');

  let cargo = fs.readFileSync('src-tauri/Cargo.toml', 'utf8');
  cargo = cargo.replace(/^version\s*=\s*"[^"]+"/m, `version = "${cliVersion}"`);
  fs.writeFileSync('src-tauri/Cargo.toml', cargo, 'utf8');
}

const activeVer = JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json', 'utf8')).version;

if (fs.existsSync('docs/index.html')) {
  let html = fs.readFileSync('docs/index.html', 'utf8');
  html = html
    .replace(/"softwareVersion":\s*"[^"]+"/g, `"softwareVersion": "${activeVer}"`)
    .replace(/Latest Release \(v[0-9.]+\)/g, `Latest Release (v${activeVer})`)
    .replace(/OpenNote v[0-9.]+/g, `OpenNote v${activeVer}`);
  fs.writeFileSync('docs/index.html', html, 'utf8');
}

if (cliVersion) {
  console.log(`Synced OpenNote version to v${activeVer} across package.json, Cargo.toml, tauri.conf.json, and docs/index.html`);
}
