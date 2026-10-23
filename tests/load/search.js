// Load test of the search API: how many searches per second the application answers, and how long they take.
//
// Run it with tests/load/run.sh (k6 in a container, nothing is installed on the machine). Settings, all optional:
//   BASE_URL   the application, as the container sees it (default http://host.docker.internal:8080)
//   MODE       "rate" (default): steps of a fixed number of new searches per second, however slow the answers are
//                       (open model); the result is reported per step
//              "users": steps of a fixed number of people who each wait for an answer, think, and search again
//                       (closed model)
//              "soak":  one constant rate for a long time (RATE searches per second, DURATION), to see whether
//                       anything drifts: delays, errors, memory
//              "spike": quiet, a sudden burst, quiet again (SPIKE levels in searches per second, STEP_SECS each),
//                       to see how fast the application recovers; the result is reported per phase
//   STEPS      for "rate": searches per second, one step each, e.g. "1,2,5,10,20" (default)
//   USERS      for "users": number of people at each step, e.g. "1,5,10,25,50" (default)
//   SPIKE      for "spike": levels, default "5,120,5"
//   RATE, DURATION   for "soak": default 40 and 10m
//   STEP_SECS  seconds each step lasts (default 30)
//
// Why the default is the open model: with a fixed number of waiting users, a slow server is asked for less work and
// the delays look better than they are ("coordinated omission"). A fixed arrival rate keeps asking.
//
// The administrator signs in once (setup) and every virtual user uses that token, so the sign-in throttling is not
// part of what is measured. Searches are sent with record=false, so they do not become "popular searches".
import http from 'k6/http';
import exec from 'k6/execution';
import { check, sleep } from 'k6';
import { Trend, Counter } from 'k6/metrics';

const BASE = __ENV.BASE_URL || 'http://host.docker.internal:8080';
const MODE = __ENV.MODE || 'rate';
const STEP_SECS = Number(__ENV.STEP_SECS || 30);
const QUERIES = JSON.parse(open('/eval/queries/library-queries.json')).queries
  .filter((q) => q.kind !== 'negative')
  .map((q) => q.q);

const searchTime = new Trend('search_duration', true);
const emptyAnswers = new Counter('search_empty_answers');

function levels(name, fallback) {
  return (__ENV[name] || fallback).split(',').map((s) => Number(s.trim())).filter((n) => n > 0);
}

// Builds the k6 stages and, for each, the phase it belongs to, so that the delays can be reported per phase.
const phases = []; // { end (ms since the start), label }
function stagesFor(targets, label) {
  const stages = [];
  let at = 0;
  targets.forEach((target, i) => {
    stages.push({ duration: '3s', target });
    at += 3000;
    phases.push({ end: at, label: 'ramp' });
    stages.push({ duration: `${STEP_SECS}s`, target });
    at += STEP_SECS * 1000;
    phases.push({ end: at, label: `${label}${i + 1}_${target}` });
  });
  return stages;
}

function scenarios() {
  if (MODE === 'users') {
    return {
      people: {
        executor: 'ramping-vus',
        startVUs: 0,
        stages: stagesFor(levels('USERS', '1,5,10,25,50'), 'users'),
        gracefulRampDown: '10s',
      },
    };
  }
  if (MODE === 'soak') {
    return {
      soak: {
        executor: 'constant-arrival-rate',
        rate: Number(__ENV.RATE || 40),
        timeUnit: '1s',
        duration: __ENV.DURATION || '10m',
        preAllocatedVUs: 50,
        maxVUs: 400,
      },
    };
  }
  const targets = MODE === 'spike' ? levels('SPIKE', '5,120,5') : levels('STEPS', '1,2,5,10,20');
  return {
    arrivals: {
      executor: 'ramping-arrival-rate',
      startRate: 1,
      timeUnit: '1s',
      preAllocatedVUs: 50,
      maxVUs: 400,
      stages: stagesFor(targets, MODE === 'spike' ? 'phase' : 'step'),
    },
  };
}

const scenarioSet = scenarios(); // fills `phases`, so it has to run before the thresholds are made

const thresholds = {
  http_req_failed: ['rate<0.01'],
  search_duration: ['p(95)<2000'],
};
// A threshold that can never fail makes k6 report the delays of each phase in the summary.
for (const p of phases) {
  if (p.label !== 'ramp') {
    thresholds[`search_duration{phase:${p.label}}`] = ['max>=0'];
  }
}

export const options = {
  scenarios: scenarioSet,
  thresholds,
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

function phaseNow() {
  const t = exec.instance.currentTestRunDuration;
  for (const p of phases) {
    if (t <= p.end) {
      return p.label;
    }
  }
  return phases.length ? phases[phases.length - 1].label : 'run';
}

export function setup() {
  const res = http.post(`${BASE}/api/auth/login`,
    JSON.stringify({ username: __ENV.WTM_ADMIN_USERNAME, password: __ENV.WTM_ADMIN_PASSWORD }),
    { headers: { 'Content-Type': 'application/json' } });
  if (res.status !== 200) {
    throw new Error(`could not sign in: ${res.status}`);
  }
  return { token: res.json('token') };
}

export default function (data) {
  const q = QUERIES[Math.floor(Math.random() * QUERIES.length)];
  const phase = phaseNow(); // the phase in which the request is SENT, not the one in which the answer comes back
  const res = http.get(`${BASE}/api/templates/search?q=${encodeURIComponent(q)}&limit=10&record=false`,
    { headers: { Authorization: `Bearer ${data.token}` }, tags: { name: 'search' } });
  searchTime.add(res.timings.duration, { phase });
  const ok = check(res, { 'status is 200': (r) => r.status === 200 });
  if (ok && res.json().length === 0) {
    emptyAnswers.add(1);
  }
  if (MODE === 'users') {
    sleep(1 + Math.random() * 2); // a person reads the answer before the next search
  }
}
