// Searches and "pick one for me" at the same time, which share the embedding model and the graphics card. The question
// is whether the heavy call slows down the searches.
//
//   RATE=30 DURATION=120s PICKS_PER_MIN=9 tests/load/run.sh mixed.js
//   PICKS_PER_MIN=0 ...       the searches alone (the comparison to run first)
//
// The server allows 10 picks a minute for one account, and one account (the administrator) is used, so the default is 9
// a minute. That is a much lower pick rate than a crowd would make: this tests the interference, not the pick capacity.
import http from 'k6/http';
import { check } from 'k6';
import { Trend, Counter } from 'k6/metrics';

const BASE = __ENV.BASE_URL || 'http://host.docker.internal:8080';
const RATE = Number(__ENV.RATE || 30);
const DURATION = __ENV.DURATION || '120s';
const PICKS = Number(__ENV.PICKS_PER_MIN || 9);
const all = JSON.parse(open('/eval/queries/library-queries.json')).queries.filter((q) => q.kind !== 'negative');
const QUERIES = all.map((q) => q.q);
const SITUATIONS = all.filter((q) => q.kind === 'situation').map((q) => q.q);

const searchTime = new Trend('search_duration', true);
const pickTime = new Trend('pick_duration', true);
const pickFallbacks = new Counter('pick_not_2xx');

const scenarios = {
  searches: {
    executor: 'constant-arrival-rate', rate: RATE, timeUnit: '1s', duration: DURATION,
    preAllocatedVUs: 50, maxVUs: 400, exec: 'search',
  },
};
if (PICKS > 0) {
  scenarios.picks = {
    executor: 'constant-arrival-rate', rate: PICKS, timeUnit: '1m', duration: DURATION,
    preAllocatedVUs: 5, maxVUs: 20, exec: 'pick',
  };
}

export const options = {
  scenarios,
  thresholds: { search_duration: ['p(95)<2000'], http_req_failed: ['rate<0.01'] },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
  const res = http.post(`${BASE}/api/auth/login`,
    JSON.stringify({ username: __ENV.WTM_ADMIN_USERNAME, password: __ENV.WTM_ADMIN_PASSWORD }),
    { headers: { 'Content-Type': 'application/json' } });
  if (res.status !== 200) {
    throw new Error(`could not sign in: ${res.status}`);
  }
  return { token: res.json('token') };
}

export function search(data) {
  const q = QUERIES[Math.floor(Math.random() * QUERIES.length)];
  const res = http.get(`${BASE}/api/templates/search?q=${encodeURIComponent(q)}&limit=10&record=false`,
    { headers: { Authorization: `Bearer ${data.token}` }, tags: { name: 'search' } });
  searchTime.add(res.timings.duration);
  check(res, { 'search: 200': (r) => r.status === 200 });
}

export function pick(data) {
  const s = SITUATIONS[Math.floor(Math.random() * SITUATIONS.length)];
  const res = http.post(`${BASE}/api/templates/pick`, JSON.stringify({ situation: s }),
    { headers: { Authorization: `Bearer ${data.token}`, 'Content-Type': 'application/json' }, tags: { name: 'pick' }, timeout: '120s' });
  pickTime.add(res.timings.duration);
  if (res.status < 200 || res.status >= 300) {
    pickFallbacks.add(1);
  }
}
