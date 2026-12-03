// Optional local setup check. Run with Node 20+ from the machine running Token Horizon.
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const origin = 'http://127.0.0.1:8889';

async function read(path) {
  const response = await fetch(origin + path, { redirect: 'error', signal: AbortSignal.timeout(3500) });
  if (!response.ok) throw new Error('Local API returned HTTP ' + response.status);
  return response.json();
}

export async function sample(readLocal = read) {
  const health = await readLocal('/health');
  if (health?.ok !== true || !['token-horizon', 'token-horizon-daemon'].includes(health.name) || !health.build?.version) {
    throw new Error('Token Horizon build identity unavailable');
  }
  const build = [health.name, health.build.version, health.build.commit || ''].join('/');
  const trends = await readLocal('/trends?window=1D');
  if (trends?.window !== '1D' || !Array.isArray(trends.points) || !Number.isSafeInteger(trends.total) || trends.total < 0) {
    throw new Error('Local activity unavailable');
  }
  return { build, total: trends.total };
}

export async function checkTracking({ observe = sample, pause = () => sleep(5000), attempts = 192, report = console.log } = {}) {
  const baseline = await observe();
  report('Token Horizon core running: ' + baseline.build + '. Use your configured client. Waiting for the local one-day token count to increase.');
  for (let i = 0; i < attempts; i++) {
    await pause();
    const next = await observe();
    if (next.build !== baseline.build || next.total < baseline.total) throw new Error('The build or usage baseline changed. Run the check again.');
    if (next.total > baseline.total) {
      report('Newly recorded activity observed on this computer.');
      return true;
    }
  }
  report('No increase observed during this check. Review your capture settings and the selected source.');
  return false;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { process.exitCode = await checkTracking() ? 0 : 1; }
  catch (error) { console.error('Setup check incomplete. ' + error.message); process.exitCode = 2; }
}
