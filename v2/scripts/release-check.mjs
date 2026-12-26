import { setTimeout as delay } from 'node:timers/promises';

export async function verifyGet(origin, route, expectedStatus, { password, afterDeploy, pause = delay } = {}) {
  const headers = password ? { Authorization: 'Basic ' + Buffer.from('kitchen:' + password).toString('base64') } : {};
  // During rollout an edge can still serve the previous Worker's response to these two GETs.
  const stale = route === '/plan/' && !password ? 401 : route === '/api/telegram' && password ? 404 : null;
  const retries = afterDeploy && expectedStatus === 200 ? 6 : 0;
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(origin + route, { headers, redirect: 'error', signal: AbortSignal.timeout(12000) });
    if (response.status === expectedStatus) return response;
    await response.body?.cancel();
    if (response.status !== stale || attempt >= retries) {
      throw new Error('Verification failed at ' + route + ' (HTTP ' + response.status + ')');
    }
    await pause(5000);
  }
}
