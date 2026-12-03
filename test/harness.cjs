// Runs src/plugin/index.js in a sandbox with a fake Pebble runtime, for tests and local runs.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '../src/plugin/index.js'), 'utf8');

/**
 * [options.fetch] stands in for fetch, [options.now] fixes the clock (change it later with
 * `setNow`), [options.quiet] false lets the plugin's console output through.
 */
function load(options) {
  const opts = options || {};
  const local = new Map();
  const handlers = {};
  const refreshed = [];
  const RealDate = Date;
  let now = opts.now;
  class FakeDate extends RealDate {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const context = {
    console: opts.quiet === false ? { log: console.error, error: console.error } : { log() {}, error() {} },
    localStorage: {
      getItem: (k) => (local.has(k) ? local.get(k) : null),
      setItem: (k, v) => local.set(k, String(v)),
      removeItem: (k) => local.delete(k),
    },
    fetch: opts.fetch || (() => Promise.reject(new Error('no fetch expected'))),
    Pebble: {
      registerSourceHandler: (h) => (handlers.source = h),
      registerConfigHandler: (h) => (handlers.config = h),
      refreshSources: (s) => refreshed.push(s),
    },
  };
  if (now !== undefined) context.Date = FakeDate;
  vm.createContext(context);
  vm.runInContext(SOURCE, context);

  const read = (request) => new Promise((resolve) => {
    handlers.source(request || { category: 'electricity', item: 'spot_price' }, {
      data: (envelope) => resolve(JSON.parse(JSON.stringify({ data: envelope }))),
      error: (code, message) => resolve({ error: code, message }),
    });
  });
  const config = (message) => new Promise((resolve) => handlers.config(message, (r) => resolve(JSON.parse(JSON.stringify(r)))));
  const setNow = (ms) => { now = ms; };
  return { context, handlers, local, refreshed, read, config, setNow };
}

module.exports = { load };

// `node test/harness.cjs`: one live read, printed as JSON, with the response's size on stderr.
// Run it with TZ=Europe/Helsinki to see the quiet hours as on a Finnish phone.
if (require.main === module) {
  const { read } = load({
    fetch: (url) => { console.error('GET ' + url); return fetch(url); },
    quiet: false,
  });
  read().then((r) => {
    const json = JSON.stringify(r.data || r);
    console.error('Response: ' + Buffer.byteLength(json) + ' bytes as JSON');
    console.log(JSON.stringify(r, null, 1));
  });
}
