// Load test of what a person does in the web client, not only of the search: open the page (random memes and hot
// searches), search once to three times, star a meme, look at the favorites, and take the star away again.
//
//   tests/load/run.sh journey.js            USERS=25,50,100 (default) people at once, each step STEP_SECS seconds
//
// Closed model: every virtual user finishes one visit, then starts the next. The administrator signs in once and the
// token is shared. A favourite is added and removed again, and one the account already had is never chosen, so
// the library is left as it was. Pictures are not
// downloaded (they come from the object storage, not from the application).
import http from 'k6/http';
import { check, group, sleep } from 'k6';

const BASE = __ENV.BASE_URL || 'http://host.docker.internal:8080';
const STEP = `${__ENV.STEP_SECS || 30}s`;
const QUERIES = JSON.parse(open('/eval/queries/library-queries.json')).queries
  .filter((q) => q.kind !== 'negative')
  .map((q) => q.q);

const users = (__ENV.USERS || '25,50,100').split(',').map((s) => Number(s.trim())).filter((n) => n > 0);

export const options = {
  scenarios: {
    visitors: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: users.flatMap((n) => [{ duration: '5s', target: n }, { duration: STEP, target: n }]),
      gracefulRampDown: '10s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{name:search}': ['p(95)<2000'],
    'http_req_duration{name:random}': ['p(95)<2000'],
    'http_req_duration{name:hot}': ['p(95)<2000'],
    'http_req_duration{name:favorite-add}': ['p(95)<2000'],
    'http_req_duration{name:favorites}': ['p(95)<2000'],
    'http_req_duration{name:favorite-remove}': ['p(95)<2000'],
  },
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
  const res = http.post(`${BASE}/api/auth/login`,
    JSON.stringify({ username: __ENV.WTM_ADMIN_USERNAME, password: __ENV.WTM_ADMIN_PASSWORD }),
    { headers: { 'Content-Type': 'application/json' } });
  if (res.status !== 200) {
    throw new Error(`could not sign in: ${res.status}`);
  }
  const token = res.json('token');
  // The favourites the account already has: the test never touches them, so the library is left exactly as it was.
  const mine = http.get(`${BASE}/api/favorites`, { headers: { Authorization: `Bearer ${token}` } });
  const existing = mine.status === 200 ? mine.json().map((f) => f.templateId || f.id) : [];
  return { token, existing };
}

export default function (data) {
  const auth = { Authorization: `Bearer ${data.token}`, 'Content-Type': 'application/json' };
  group('open the page', () => {
    check(http.get(`${BASE}/api/library/random`, { headers: auth, tags: { name: 'random' } }), { 'random: 200': (r) => r.status === 200 });
    check(http.get(`${BASE}/api/library/hot-searches`, { headers: auth, tags: { name: 'hot' } }), { 'hot: 200': (r) => r.status === 200 });
  });
  sleep(1 + Math.random());
  let first = null;
  const searches = 1 + Math.floor(Math.random() * 3);
  for (let i = 0; i < searches; i += 1) {
    const q = QUERIES[Math.floor(Math.random() * QUERIES.length)];
    const res = http.get(`${BASE}/api/templates/search?q=${encodeURIComponent(q)}&limit=10&record=false`,
      { headers: auth, tags: { name: 'search' } });
    check(res, { 'search: 200': (r) => r.status === 200 });
    if (res.status === 200 && !first) {
      const fresh = res.json().find((r) => !data.existing.includes(r.templateId));
      first = fresh ? fresh.templateId : null;
    }
    sleep(1 + Math.random() * 2);
  }
  if (first) {
    group('favourite', () => {
      check(http.put(`${BASE}/api/favorites/${first}`, null, { headers: auth, tags: { name: 'favorite-add' } }), { 'add: 2xx': (r) => r.status >= 200 && r.status < 300 });
      check(http.get(`${BASE}/api/favorites`, { headers: auth, tags: { name: 'favorites' } }), { 'list: 200': (r) => r.status === 200 });
      check(http.del(`${BASE}/api/favorites/${first}`, null, { headers: auth, tags: { name: 'favorite-remove' } }), { 'remove: 2xx': (r) => r.status >= 200 && r.status < 300 });
    });
  }
  sleep(1);
}
