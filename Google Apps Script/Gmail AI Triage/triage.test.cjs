// node triage.test.cjs — symulacja bez usług Google.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const state = {};
const props = {
  getProperties: () => ({ ...state }),
  getKeys: () => Object.keys(state),
  getProperty: k => state[k],
  setProperty: (k, v) => { state[k] = v; },
  setProperties: values => Object.assign(state, values),
  deleteProperty: k => delete state[k]
};
let triggers = [], seq = 0, now = 0, archived = 0;
const calls = [], reports = [], logs = [];
const items = Array.from({ length: 28 }, (_, i) => ({
  threadId: 't' + i, lastMessageId: 'm' + i, from: 'user@example.org', subject: 'Test',
  thread: {
    refresh() {}, getLabels: () => [],
    getMessages: () => [{ getId: () => items[i].lastMessageId }],
    moveToArchive() { archived++; }
  }
}));
const ctx = {
  Date: class extends Date {
    constructor() { super(now); }
    static now() { return now; }
  },
  Logger: { log: (...args) => logs.push(args) },
  Utilities: { formatDate: () => '20261218', sleep: () => assert.fail('Czekanie po 503') },
  LockService: { getUserLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  PropertiesService: { getUserProperties: () => props, getScriptProperties: () => props },
  ScriptApp: {
    getProjectTriggers: () => triggers.slice(),
    deleteTrigger: t => { triggers = triggers.filter(x => x !== t); },
    newTrigger: handler => ({
      timeBased() { return this; },
      after(delay) { this.delay = delay; return this; },
      create() {
        const id = String(++seq);
        const t = { getHandlerFunction: () => handler, getUniqueId: () => id, delay: this.delay };
        triggers.push(t);
        return t;
      }
    })
  },
  GmailApp: { search: () => [] },
  UrlFetchApp: {
    fetch(url, opts) {
      assert.ok(opts.timeoutSeconds > 0 && opts.timeoutSeconds <= 45);
      const { model, input } = JSON.parse(opts.payload);
      const ids = JSON.parse(input.slice(input.indexOf('[\n'))).map(x => x.thread_id);
      calls.push({ model, ids });
      if (calls.length === 1) return { getResponseCode: () => 503, getContentText: () => '{}' };
      if (calls.length === 2) now += 269000;
      const results = ids.map(thread_id => ({
        thread_id, section: 'CURRENT_OTHER', summary: 'Test', action_tag: '', suggested_reply: 'OK'
      }));
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({
          usage: { total_input_tokens: 10, total_output_tokens: 5, total_tokens: 15 },
          outputs: [{ type: 'text', text: JSON.stringify({ results }) }]
        })
      };
    }
  }
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'Gmail-AI-Triage.js'), 'utf8'), ctx);
Object.assign(ctx, {
  getGeminiApiKey_: () => 'test', getWebAppUrl_: () => 'test', ensureLabelsExist_: () => ({}),
  resolveEffectiveStartWindow_: () => ({}), loadProcessedMap_: () => ({}), saveProcessedMap_() {},
  fetchUnprocessedThreads_: () => ({ items, skippedBlacklisted: 0 }),
  findActiveTriageInboxThreads_: () => [], saveReportSnapshot_: () => 'test',
  applyExclusiveTriageLabel_() {}, sendSummaryEmail_: data => reports.push(data)
});
ctx.runGmailAiTriage();
assert.deepEqual(calls.map(c => c.model), ['gemini-3.5-flash-lite', 'gemini-3.8-flash']);
assert.equal(archived, 0);
assert.equal(reports.length, 0);
assert.equal(triggers.length, 1);
assert.equal(triggers[0].delay, 60000);
assert.equal(props.getKeys().filter(k => k.startsWith('TRIAGE_AI_')).length, 8);
const event = { triggerUid: triggers[0].getUniqueId() };
items[2].lastMessageId = 'new';
ctx.resumeGmailAiTriage(event);
assert.deepEqual(calls.slice(2).flatMap(c => c.ids), ['t2', ...items.slice(8).map(i => i.threadId)]);
assert.equal(reports.length, 1);
assert.equal(reports[0].counts.visibleTotal, 28);
assert.equal(archived, 28);
assert.equal(triggers.length, 0);
assert.ok(!props.getKeys().some(k => k.startsWith('TRIAGE_AI_')));
assert.ok(logs.some(args => args[0].includes('Tokeny Gemini') && args[4] === 15));
ctx.resumeGmailAiTriage(event);
assert.equal(reports.length, 1);
ctx.UrlFetchApp.fetch = () => ({ getResponseCode: () => 503, getContentText: () => '{}' });
ctx.testDryRun();
assert.equal(triggers.length, 0);
ctx.runGmailAiTriage();
assert.equal(triggers.length, 1);
assert.equal(reports.length, 1);
assert.equal(archived, 28);
console.log('OK — 503, limit czasu, wznowienie, nowa odpowiedź, raport, tokeny, dry run i awaria API.');

const resume = () => ctx.resumeGmailAiTriage({ triggerUid: triggers[0].getUniqueId() });
for (let i = 0; i < 4; i++) resume();
assert.throws(resume, /Wyczerpano wznowienia/);
assert.equal(triggers.length, 0);
assert.equal(reports.length, 1);
assert.equal(archived, 28);

const moved = [];
ctx.GmailApp.search = () => ['unknown', 'changed', 'known'].map(id => ({
  getId: () => id,
  getLabels: () => [{ getName: () => 'AI-Triage/Istotne' }],
  getMessages: () => [{ getId: () => 'current' }],
  getFirstMessageSubject: () => 'Test',
  moveToArchive: () => moved.push(id)
}));
ctx.archiveAllInboxThreads_({ changed: 'old', known: 'current' });
assert.deepEqual(moved, ['known']);
console.log('OK — limit wznowień i ochrona nieocenionych wiadomości.');
