// Local stand-in for the cron Worker while the app is shared from this PC (deploy/START-SHARE).
// Every minute: POST /api/internal/cron with the same task schedule as worker-cron.
// Usage: node scripts/share-cron.mjs <port>   (reads CRON_SECRET from the LF_CRON_SECRET env var)
const port = Number(process.argv[2] || 3002);
const secret = process.env.LF_CRON_SECRET || '';

function tasksForMinute(d) {
  const m = d.getUTCMinutes();
  const t = ['flush'];
  if (m % 5 === 0) t.push('reminders');
  if (m === 20) t.push('ads');
  if (m % 30 === 0) t.push('stats');
  return t;
}

async function tick() {
  const tasks = tasksForMinute(new Date()).join(',');
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/internal/cron?tasks=${tasks}`, { method: 'POST', headers: { 'x-cron-secret': secret } });
    if (!res.ok) console.log(`[cron] ${tasks}: HTTP ${res.status}`);
  } catch {
    // app not up yet / restarting: try again next minute
  }
}

// align to the start of each minute
setTimeout(function loop() {
  tick();
  setTimeout(loop, 60_000 - (Date.now() % 60_000) + 500);
}, 60_000 - (Date.now() % 60_000) + 500);
