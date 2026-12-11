// Production start-up: bring the database up to date, then start the API server.
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const prismaCli = require.resolve('prisma/build/index.js');
const result = spawnSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
  cwd: __dirname,
  stdio: 'inherit',
});
if (result.status !== 0) {
  console.error('Database update failed; not starting the server.');
  process.exit(result.status ?? 1);
}
require(path.join(__dirname, 'dist/main.js'));
