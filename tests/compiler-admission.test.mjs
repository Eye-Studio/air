import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');
const assignment = 'window.EngineWebGPUProPipelines = {';
assert.equal(source.split(assignment).length, 2, 'unique final production export anchor');
function load(inject = true) {
  const context = { window: { EngineRayPassManifest: {
    PRO_RENDER_CORE_ORDER: [], PRO_RENDER_REFLECTION_ORDER: [], PRO_RENDER_OPTIONAL_ORDER: [],
  } } };
  vm.createContext(context);
  vm.runInContext(inject ? source.replace(assignment,
    assignment + ' createCompilerAdmission, compilerPriorityIsForeground,') : source, context);
  return context.window.EngineWebGPUProPipelines;
}
const create = load().createCompilerAdmission;
const isForeground = load().compilerPriorityIsForeground;
const deferred = () => { let resolve; const promise = new Promise(a => { resolve = a; }); return { promise, resolve }; };
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const outcome = promise => promise.then(value => ({ ok: true, value }), reason => ({ ok: false, reason }));
const options = (canStartBackground = () => true, assertOpen = () => {}) => ({ canStartBackground, assertOpen });
const background = { isBackground: () => true };

const ownershipExpression = source.match(/const foregroundOwned = ([^;]+);/g);
assert.equal(ownershipExpression?.length, 1, 'unique production foreground ownership policy');
const ownershipPolicy = ownershipExpression[0].slice('const foregroundOwned = '.length, -1);
const registration = source.match(/let priority = bank\.compilePriorities\.get\(passId\);[\s\S]*?compilerAdmission\.notify\(\);/g);
assert.equal(registration?.length, 1, 'unique production token registration');
const backgroundExpression = source.match(/isBackground: \(\) => !compilerPriorityIsForeground\(priority\)[^\r\n]+/g);
assert.equal(backgroundExpression?.length, 1, 'unique production captured leaf policy');
const leafPolicy = backgroundExpression[0].slice('isBackground: () => '.length).replace(/ \}\);$/, '');
function productionPriority(state, bank, passId, inherited = {}, oldPolicy = false) {
  bank.compilePriorities ||= new Map();
  const context = { bank, passId, options: inherited,
    AERIAL_FIELD_ENTRIES: { aerialFieldProduce: [], aerialFieldResolve: [] },
    compilerPriorityIsForeground: isForeground, compilerAdmission: state.compilerAdmission ?? { notify() {} },
    get activeBank() { return state.activeBank; },
  };
  vm.createContext(context);
  return vm.runInContext(`(() => {
    const foregroundOwned = ${ownershipPolicy};
    ${registration[0]}
    return { foregroundOwned, priority, isBackground: () => ${oldPolicy
      ? 'Boolean(AERIAL_FIELD_ENTRIES[passId]) || bank.reliefSourceCapability !== activeBank.reliefSourceCapability'
      : leafPolicy} };
  })()`, context);
}

test('production families capture foreground ownership, retain it and propagate it to every child', () => {
  assert.match(source, /if \(compilerPriorityIsForeground\(priority\)\) retainForeground\(attempt\);/);
  assert.match(source, /for \(const stage of transports\[passId\]\.stages\) await compilePass\(stage.id,\s*\{ \.\.\.options, foregroundFamily: priority \}, bank\);/);
  assert.match(source, /if \(compilePromises\[passId\]\) return tracked\(\);/);
  assert.ok(source.indexOf(registration[0]) < source.indexOf('if (compilePromises[passId]) return tracked();'));
  assert.match(ownershipPolicy, /!AERIAL_FIELD_ENTRIES\[passId\]/);
});

test('a shared queued leaf and a promoted family retain upgraded ownership for existing and later work', async () => {
  const bank = { reliefSourceCapability: 'full' }, state = { activeBank: { reliefSourceCapability: 'single-point-v3' } };
  const queue = create(options(() => false)), calls = [];
  const shared = productionPriority(state, bank, 'specularSolarLighting');
  const waiting = outcome(queue.enqueue(() => calls.push('shared-leaf'), shared));
  await settle(); assert.equal(queue.snapshot().queued, 1);
  productionPriority(state, bank, 'specularSolarLighting', { foregroundOwned: true });
  assert.equal(shared.isBackground(), false, 'the existing closure sees promotion, not only the new requester');
  queue.notify(); await settle(); assert.equal((await waiting).ok, true);
  const family = productionPriority(state, bank, 'specular');
  assert.equal(family.foregroundOwned, false);
  productionPriority(state, bank, 'specular', { foregroundOwned: true });
  const later = productionPriority(state, bank, 'specularCompose', { foregroundFamily: family.priority });
  await queue.enqueue(() => calls.push('late-child'), later);
  assert.deepEqual(calls, ['shared-leaf', 'late-child']); queue.stop();
});

test('already queued shared family promotes its existing shared child across activate/join/switch-away', async () => {
  const bank = { reliefSourceCapability: 'single-point-v3' };
  const other = { reliefSourceCapability: 'full' }, state = { activeBank: other };
  const held = new Set(), calls = [];
  const queue = create(options(() => held.size === 0));
  state.compilerAdmission = queue;
  const trackedSource = source.match(/const tracked = \(\) => \{[\s\S]*?\n      \};/)[0];
  bank.preparationRecords ||= new Map();
  const track = (passId, priority, compilePromises) => vm.runInNewContext(trackedSource + '; tracked();', {
    bank, passId, priority, compilePromises, compilerPriorityIsForeground: isForeground,
    notePreparation() {}, compilationStopped: false, signal: undefined,
    retainForeground(attempt) {
      held.add(attempt);
      const release = () => { held.delete(attempt); queue.notify(); };
      attempt.then(release, release);
    },
  });
  // Hold the gate while the initially background family and shared leaf queue.
  const blocker = {}; held.add(blocker);
  const family = productionPriority(state, bank, 'specular');
  const child = productionPriority(state, bank, 'specularSolarLighting');
  const childJob = queue.enqueue(() => {
    assert.ok(held.has(familyJob), 'the promoted family still holds its own gate');
    calls.push('existing-child');
  }, child);
  const compilePromises = { specular: childJob.then(() => 'family-ready') };
  const familyJob = compilePromises.specular;
  const childOptions = source.match(/\{ \.\.\.options, foregroundFamily: priority \}/g);
  assert.equal(childOptions?.length, 1, 'actual production child propagation');
  const inherited = vm.runInNewContext('(' + childOptions[0] + ')', { options: {}, priority: family.priority });
  const joinedChild = productionPriority(state, bank, 'specularSolarLighting', inherited);
  assert.equal(joinedChild.priority, child.priority, 'registration attaches to the already queued token');
  track('specular', family.priority, compilePromises);
  await settle(); assert.equal(queue.snapshot().queued, 1); assert.deepEqual(calls, []);
  state.activeBank = bank;
  const joinedFamily = productionPriority(state, bank, 'specular');
  assert.equal(joinedFamily.priority, family.priority, 'foreground join reuses the shared family token');
  track('specular', joinedFamily.priority, compilePromises);
  state.activeBank = other;
  assert.equal(child.isBackground(), false, 'existing child observes promotion through its parent token');
  try {
    await settle();
    assert.deepEqual(calls, ['existing-child']);
    assert.equal(await familyJob, 'family-ready');
    assert.equal(held.has(blocker), true, 'progress does not require opening the background gate');
    assert.equal(held.has(familyJob), false);
    assert.equal(bank.compilePriorities.has('specular'), false);
  } finally { queue.stop(); held.clear(); }
  await queue.whenIdle();
});

test('actual token helper handles cyclic, shared and deep lineage without recursion', () => {
  const a = { foreground: false, parents: new Set() };
  const b = { foreground: false, parents: new Set([a]) };
  a.parents.add(b); a.parents.add(a);
  assert.equal(isForeground(a), false);
  const promoted = { foreground: true, parents: new Set() };
  b.parents.add(promoted);
  assert.equal(isForeground(a), true);
  promoted.foreground = false;
  let deep = a;
  for (let i = 0; i < 12000; i++) deep = { foreground: false, parents: new Set([deep, b]) };
  assert.equal(isForeground(deep), false);
  promoted.foreground = true;
  assert.equal(isForeground(deep), true);
});

test('actual tracked promise releases priority on success/failure without demoting a replacement attempt', async () => {
  const trackedSource = source.match(/const tracked = \(\) => \{[\s\S]*?\n      \};/)[0];
  for (const failed of [false, true]) {
    let resolve, reject;
    const promise = new Promise((a, b) => { resolve = a; reject = b; });
    const priority = { foreground: true, parents: new Set() };
    const bank = { compilePriorities: new Map([['leaf', priority]]), preparationRecords: new Map() }, compilePromises = { leaf: promise };
    const retained = [];
    const ctx = { bank, compilePromises, passId: 'leaf', priority, compilerPriorityIsForeground: isForeground,
      notePreparation() {}, compilationStopped: false, signal: undefined,
      retainForeground(attempt) { retained.push(attempt); } };
    const tracked = vm.runInNewContext(trackedSource + '; tracked;', ctx);
    const result = outcome(tracked());
    if (failed) reject(Error('failure')); else resolve();
    await result; await settle(); assert.equal(bank.compilePriorities.size, 0);
    assert.deepEqual(retained, [promise]);
    assert.equal(Object.hasOwn(compilePromises, 'leaf'), !failed);
  }
  for (const replacePromise of [false, true]) {
    for (const replaceToken of [false, true]) {
      if (!replacePromise && !replaceToken) continue;
      let reject;
      const old = new Promise((resolve, fail) => { reject = fail; });
      const priority = { foreground: true, parents: new Set() };
      const replacement = { foreground: true, parents: new Set() };
      const bank = { compilePriorities: new Map([['leaf', priority]]), preparationRecords: new Map() }, compilePromises = { leaf: old };
      const ctx = { bank, compilePromises, passId: 'leaf', priority,
        compilerPriorityIsForeground: isForeground, notePreparation() {},
        compilationStopped: false, signal: undefined, retainForeground() {} };
      vm.runInNewContext(trackedSource + '; tracked();', ctx);
      if (replacePromise) compilePromises.leaf = Promise.resolve('replacement');
      if (replaceToken) bank.compilePriorities.set('leaf', replacement);
      reject(Error('old attempt failed')); await settle();
      assert.equal(bank.compilePriorities.get('leaf'), replaceToken ? replacement : priority);
      if (replacePromise) assert.equal(await compilePromises.leaf, 'replacement');
      else assert.equal(Object.hasOwn(compilePromises, 'leaf'), false);
    }
  }
});

test('queued foreground and inherited later family child run through their held gate after bank publication', async () => {
  const bank = { reliefSourceCapability: 'single-point-v3' }, state = { activeBank: bank };
  let familyHeld = true;
  const queue = create(options(() => !familyHeld)), calls = [];
  const parent = productionPriority(state, bank, 'specular');
  const first = productionPriority(state, bank, 'specularSolarLighting');
  assert.equal(parent.foregroundOwned, true); assert.equal(first.foregroundOwned, true);
  const pending = outcome(queue.enqueue(() => calls.push('queued-before-publication'), first));
  state.activeBank = { reliefSourceCapability: 'full' };
  try {
    await settle();
    assert.deepEqual(calls, ['queued-before-publication']);
    assert.equal((await pending).ok, true);
    // The second child is created AFTER publication, not merely queued before it.
    assert.equal(productionPriority(state, bank, 'specularCompose').foregroundOwned, false);
    const later = productionPriority(state, bank, 'specularCompose', { foregroundFamily: parent.priority });
    assert.equal(isForeground(later.priority), true); assert.equal(later.isBackground(), false);
    const next = outcome(queue.enqueue(() => calls.push('inherited-later-child'), later));
    await settle();
    assert.deepEqual(calls, ['queued-before-publication', 'inherited-later-child']);
    assert.equal((await next).ok, true);
    assert.equal(queue.snapshot().queued, 0);
    assert.equal(familyHeld, true, 'children progress without releasing their own family gate');
  } finally { familyHeld = false; queue.stop(); }
});

test('originally inactive production job remains background until the admission gate opens', async () => {
  const bank = { reliefSourceCapability: 'point-pair-v3-v4' };
  const state = { activeBank: { reliefSourceCapability: 'single-point-v3' } };
  let allowed = false, ran = false;
  const queue = create(options(() => allowed)), priority = productionPriority(state, bank, 'specularSolarLighting');
  const job = outcome(queue.enqueue(() => { ran = true; }, priority));
  try {
    assert.equal(priority.foregroundOwned, false);
    state.activeBank = { reliefSourceCapability: 'full' };
    await settle();
    assert.equal(priority.isBackground(), true); assert.equal(ran, false);
    assert.equal(queue.snapshot().queued, 1); assert.equal(queue.snapshot().running, false);
    allowed = true; queue.notify(); await settle();
    assert.equal(ran, true); assert.equal((await job).ok, true);
  } finally { queue.stop(); }
});

test('Aerial production leaves never inherit foreground ownership, even in the active bank', async () => {
  const bank = { reliefSourceCapability: 'single-point-v3' }, state = { activeBank: bank };
  let allowed = false; const calls = [];
  const queue = create(options(() => allowed)), jobs = [];
  try {
    for (const name of ['aerialFieldProduce', 'aerialFieldResolve']) {
      const priority = productionPriority(state, bank, name, { foregroundOwned: true,
        foregroundFamily: { foreground: true, parents: new Set() } });
      assert.equal(priority.foregroundOwned, false); assert.equal(priority.isBackground(), true);
      assert.equal(priority.priority.parents.size, 0);
      jobs.push(outcome(queue.enqueue(() => calls.push(name), priority)));
    }
    state.activeBank = { reliefSourceCapability: 'full' };
    await settle(); assert.deepEqual(calls, []); assert.equal(queue.snapshot().queued, 2);
    allowed = true; queue.notify(); await settle();
    assert.deepEqual(calls, ['aerialFieldProduce', 'aerialFieldResolve']);
    for (const job of jobs) assert.equal((await job).ok, true);
  } finally { queue.stop(); }
});

test('old dynamic bank policy counterfactual stays queued behind its own held gate, then stops cleanly', async () => {
  const bank = { reliefSourceCapability: 'single-point-v3' }, state = { activeBank: bank };
  const familyHeld = true, queue = create(options(() => !familyHeld)); let ran = false;
  const old = productionPriority(state, bank, 'specularSolarLighting', {}, true);
  const job = outcome(queue.enqueue(() => { ran = true; }, old));
  state.activeBank = { reliefSourceCapability: 'full' };
  try {
    await settle();
    assert.equal(old.foregroundOwned, true, 'the job originally belonged to the retained foreground family');
    assert.equal(old.isBackground(), true, 'old dynamic classification loses that ownership');
    assert.equal(ran, false); assert.equal(queue.snapshot().queued, 1); assert.equal(queue.snapshot().running, false);
  } finally { queue.stop(); }
  const result = await job;
  assert.equal(result.ok, false); assert.match(String(result.reason), /disposed/);
  await queue.whenIdle(); assert.equal(ran, false); assert.equal(queue.snapshot().queued, 0);
});

test('VM-only export injection leaves actual production API untouched', () => {
  assert.deepEqual(Object.keys(load(false)).sort(), ['createWebGPUProRenderPipelines', 'getProResourceContracts']);
  assert.equal(typeof create, 'function');
  assert.equal(typeof isForeground, 'function');
  assert.equal(source.includes('getProResourceContracts, createCompilerAdmission };'), false);
});

test('late foreground overtakes queued background, with no concurrent work', { timeout: 5000 }, async () => {
  const queue = create(options()), blocker = deferred(), entered = deferred(), calls = [];
  let active = 0, maximum = 0;
  const work = (name, wait) => async () => {
    active++; maximum = Math.max(maximum, active); calls.push(name);
    try { if (wait) { entered.resolve(); await wait; } return name; }
    finally { active--; }
  };
  const first = queue.enqueue(work('started', blocker.promise)); await entered.promise;
  const bg1 = queue.enqueue(work('bg1'), background), bg2 = queue.enqueue(work('bg2'), background);
  const foreground = queue.enqueue(work('late-foreground'));
  assert.equal(queue.snapshot().queued, 3);
  blocker.resolve();
  assert.equal(await first, 'started'); assert.equal(await foreground, 'late-foreground');
  await bg1; await bg2; await queue.whenIdle(); await settle();
  assert.deepEqual(calls, ['started', 'late-foreground', 'bg1', 'bg2']);
  assert.equal(maximum, 1); assert.equal(active, 0);
  assert.equal(queue.snapshot().running, false); assert.equal(queue.snapshot().queued, 0);
});

test('opt-in lazy canonical Direct is production-foreground and never fans out under pair glass', { timeout: 5000 }, async () => {
  // Production pin: incompatible-method lazy generic uses isBackground: () => false.
  const lazyBlock = source.slice(
    source.indexOf('function ensureLazyGenericDirectLighting'),
    source.indexOf('function setInitialAuthoredDirectLocalMethod'),
  );
  assert.match(lazyBlock, /isBackground:\s*\(\)\s*=>\s*false/);
  assert.doesNotMatch(lazyBlock, /isBackground:\s*\(\)\s*=>\s*true/);
  assert.match(lazyBlock, /retainForeground\(method3GenericJob\)/);
  assert.match(lazyBlock, /rocketDirectMethod3CompletionStillOwnsBank/);

  const queue = create(options()), blocker = deferred(), entered = deferred(), calls = [];
  let active = 0, maximum = 0;
  const work = (name, wait) => async () => {
    active++; maximum = Math.max(maximum, active); calls.push(name);
    try { if (wait) { entered.resolve(); await wait; } return name; }
    finally { active--; }
  };
  // In-flight pair-bank glassLighting must not be preempted.
  const glass = queue.enqueue(work('pair-glassLighting', blocker.promise), background);
  await entered.promise;
  const pairQueued = queue.enqueue(work('pair-queued-bg'), background);
  // Hard → wantGeneric: schedule lazy canonical Direct as foreground at next serial boundary.
  const lazyGeneric = queue.enqueue(work('lazy-generic-direct'), { isBackground: () => false });
  assert.equal(queue.snapshot().queued, 2);
  assert.equal(queue.snapshot().running, true);
  assert.deepEqual(calls, ['pair-glassLighting'], 'running shader is never preempted');
  blocker.resolve();
  assert.equal(await glass, 'pair-glassLighting');
  assert.equal(await lazyGeneric, 'lazy-generic-direct');
  await pairQueued; await queue.whenIdle(); await settle();
  assert.deepEqual(calls, ['pair-glassLighting', 'lazy-generic-direct', 'pair-queued-bg']);
  assert.equal(maximum, 1, 'admission stays serial; no fan-out');
  assert.equal(active, 0);
});

test('active-family gate holds background outside slot, permits foreground and progresses after notify', { timeout: 5000 }, async () => {
  let familyActive = true; const calls = [];
  const queue = create(options(() => !familyActive));
  const bg = queue.enqueue(() => calls.push('background'), background);
  await settle(); assert.equal(queue.snapshot().running, false); assert.equal(queue.snapshot().queued, 1);
  let idle = false; const drained = queue.whenIdle().then(() => { idle = true; });
  await queue.enqueue(() => calls.push('foreground')); await settle();
  assert.deepEqual(calls, ['foreground']); assert.equal(idle, false);
  familyActive = false; queue.notify(); await bg; await drained;
  assert.deepEqual(calls, ['foreground', 'background']);
});

test('classification is reevaluated at selection rather than fixed at enqueue', { timeout: 5000 }, async () => {
  let secondIsBackground = true, allowed = false; const calls = [];
  const queue = create(options(() => allowed));
  const first = queue.enqueue(() => calls.push('first'), background);
  const second = queue.enqueue(() => calls.push('second'), { isBackground: () => secondIsBackground });
  await settle(); assert.deepEqual(calls, []);
  secondIsBackground = false; queue.notify(); await second;
  assert.deepEqual(calls, ['second']); assert.equal(queue.snapshot().queued, 1);
  allowed = true; queue.notify(); await first; await queue.whenIdle();
  assert.deepEqual(calls, ['second', 'first']);
});

test('falsey synchronous and async failures preserve exact reasons and do not poison subsequent work', { timeout: 5000 }, async () => {
  const queue = create(options());
  for (const reason of [undefined, null, false, 0, '']) {
    const sync = outcome(queue.enqueue(() => { throw reason; }));
    const async = outcome(queue.enqueue(() => Promise.reject(reason)));
    const next = queue.enqueue(() => 17);
    assert.deepEqual(await sync, { ok: false, reason });
    assert.deepEqual(await async, { ok: false, reason });
    assert.equal(await next, 17);
  }
  await queue.whenIdle();
});

test('stop rejects gated queued work, drains waiters, is idempotent and forbids later enqueue', { timeout: 5000 }, async () => {
  const queue = create(options(() => false)); let executed = 0;
  const a = outcome(queue.enqueue(() => executed++, background));
  const b = outcome(queue.enqueue(() => executed++, background));
  await settle(); let idle = false;
  const drain = queue.whenIdle().then(() => { idle = true; });
  await settle(); assert.equal(idle, false);
  queue.stop(); queue.stop(); queue.notify();
  for (const result of [await a, await b]) { assert.equal(result.ok, false); assert.match(String(result.reason), /disposed/); }
  await drain; assert.equal(executed, 0); assert.equal(queue.snapshot().stopped, true);
  await assert.rejects(queue.enqueue(() => executed++), /disposed/);
  assert.equal(executed, 0);
});

test('stop rejects queued jobs but drains already-started work without cancelling it', { timeout: 5000 }, async () => {
  const queue = create(options()), entered = deferred(), work = deferred(); let executed = 0;
  const running = queue.enqueue(() => { executed++; entered.resolve(); return work.promise; });
  await entered.promise;
  const queued = outcome(queue.enqueue(() => assert.fail('queued job started after stop')));
  queue.stop(); assert.equal(queue.snapshot().running, true);
  assert.equal((await queued).ok, false);
  let drained = false; const idle = queue.whenIdle().then(() => { drained = true; });
  await settle(); assert.equal(drained, false);
  work.resolve('completed'); assert.equal(await running, 'completed'); await idle; await settle();
  assert.equal(executed, 1); assert.equal(queue.snapshot().running, false);
});

test('reserved but not executed work cannot start after stop', { timeout: 5000 }, async () => {
  const queue = create(options()); let executed = 0;
  const job = outcome(queue.enqueue(() => executed++));
  // pump reserves a job in one microtask; work executes in the next microtask.
  await Promise.resolve();
  assert.equal(queue.snapshot().running, true); assert.equal(executed, 0);
  queue.stop(); const result = await job; await queue.whenIdle();
  assert.equal(result.ok, false); assert.match(String(result.reason), /disposed/); assert.equal(executed, 0);
});

test('assertOpen and invalid/throwing callbacks reject safely without executing work or poisoning admission', { timeout: 5000 }, async () => {
  let open = false, executed = 0;
  const queue = create(options(() => true, () => { if (!open) throw Error('scene closed'); }));
  await assert.rejects(queue.enqueue(() => executed++), /scene closed/);
  assert.equal(executed, 0); open = true;
  assert.equal(await queue.enqueue(() => ++executed), 1);
  for (const bad of [null, false, 1, {}]) {
    assert.throws(() => queue.enqueue(bad), error => error.name === 'TypeError');
    assert.throws(() => queue.enqueue(() => {}, { isBackground: bad }), error => error.name === 'TypeError');
  }
  const classified = outcome(queue.enqueue(() => assert.fail('bad classifier work'), { isBackground() { throw Error('classification failed'); } }));
  const sibling = outcome(queue.enqueue(() => assert.fail('rejected batch sibling')));
  assert.match(String((await classified).reason), /classification failed/);
  assert.match(String((await sibling).reason), /classification failed/);
  assert.equal(await queue.enqueue(() => 23), 23); await queue.whenIdle();
  const invalidGate = create(options(null));
  const gated = await outcome(invalidGate.enqueue(() => assert.fail('invalid gate'), background));
  assert.equal(gated.ok, false); assert.equal(gated.reason.name, 'TypeError'); await invalidGate.whenIdle();
  const invalidOpen = create(options(() => true, null));
  const closed = await outcome(invalidOpen.enqueue(() => assert.fail('invalid assertOpen')));
  assert.equal(closed.ok, false); assert.equal(closed.reason.name, 'TypeError'); await invalidOpen.whenIdle();
});

function loadRocketReliefDemandHelpers() {
  const start = source.indexOf('function rocketReliefAdmittedDemandPasses(');
  const end = source.indexOf('function rocketDirectMethod3OwnerOwnsBank(', start);
  assert.ok(start > 0 && end > start);
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${source.slice(start, end)}
    this.admittedDemand = rocketReliefAdmittedDemandPasses;
    this.bankReady = rocketReliefBankIsReady;`, context);
  return context;
}

test('adversarial deferred Rocket relief: pending irrelevant, simultaneous demand growth, late completion, cancellation', { timeout: 5000 }, async () => {
  assert.match(source, /const reliefRequiredPasses = \(\) => rocketDirectMethod3/);
  assert.match(source, /rocketReliefAdmittedDemandPasses\(/);
  assert.match(source, /\.\.\.Object\.keys\(activeBank\.pipelines\), \.\.\.Object\.keys\(activeBank\.compilePromises\)/);
  assert.ok(source.indexOf('const requiredCloudPasses = ()') < source.indexOf('const reliefRequiredPasses = ()'),
    'cloud keeps legacy union; Rocket relief branches after it');

  const helpers = loadRocketReliefDemandHelpers();
  const core = ['trace', 'direct', 'output'];
  const aerial = { aerialFieldProduce: 1 };
  const active = { pipelines: { trace: 1, direct: 1, output: 1 }, compilePromises: {} };
  const target = { pipelines: { trace: 1, direct: 1, output: 1 } };

  const queue = create(options());
  const irrelevantGate = deferred();
  const irrelevant = queue.enqueue(async () => {
    await irrelevantGate.promise;
    return 'glossy-ready';
  }, background);
  active.compilePromises.glossy = irrelevant;
  const demandWhilePending = helpers.admittedDemand({
    corePassOrder: core,
    activePipelines: active.pipelines,
    aerialFieldEntries: aerial,
  });
  assert.equal(demandWhilePending.includes('glossy'), false);
  assert.equal(helpers.bankReady(target, demandWhilePending), true,
    'pending irrelevant compilePromise must not block relief readiness');

  // Simultaneous demand growth: glass + cooperative atmosphere appear together
  // while an irrelevant pending pass still exists on the old bank.
  const simultaneousDemand = helpers.admittedDemand({
    corePassOrder: core,
    cooperativeAtmosphere: true,
    transmissionRequestedBy: 'observer-encode',
    activePipelines: active.pipelines,
    aerialFieldEntries: aerial,
  });
  assert.ok(simultaneousDemand.includes('glass'));
  assert.ok(simultaneousDemand.includes('atmosphereClouds'));
  assert.equal(simultaneousDemand.includes('glossy'), false,
    'simultaneous demand growth must not admit pending irrelevant glossy');
  assert.equal(helpers.bankReady(target, simultaneousDemand), false);
  target.pipelines.glass = 1;
  assert.equal(helpers.bankReady(target, simultaneousDemand), false,
    'glass alone is not enough when atmosphereClouds also grew');
  target.pipelines.atmosphereClouds = 1;
  assert.equal(helpers.bankReady(target, simultaneousDemand), true);

  // Late completion of the irrelevant job publishes only after it lands in pipelines.
  irrelevantGate.resolve();
  assert.equal(await irrelevant, 'glossy-ready');
  delete active.compilePromises.glossy;
  assert.equal(helpers.admittedDemand({
    corePassOrder: core,
    activePipelines: active.pipelines,
    aerialFieldEntries: aerial,
  }).includes('glossy'), false);
  active.pipelines.glossy = 1;
  assert.ok(helpers.admittedDemand({
    corePassOrder: core,
    activePipelines: active.pipelines,
    aerialFieldEntries: aerial,
  }).includes('glossy'));

  // Cancellation: disposed queue must not leave a false-ready publication path.
  const cancelQueue = create(options(() => false));
  const cancelled = outcome(cancelQueue.enqueue(() => assert.fail('cancelled work ran'), background));
  cancelQueue.stop();
  const cancelResult = await cancelled;
  assert.equal(cancelResult.ok, false);
  assert.match(String(cancelResult.reason), /disposed/);
  const cancelDemand = helpers.admittedDemand({
    corePassOrder: core,
    transmissionRequestedBy: 'retry',
    activePipelines: { trace: 1, direct: 1, output: 1 },
    aerialFieldEntries: aerial,
  });
  assert.equal(helpers.bankReady({ pipelines: { trace: 1, direct: 1, output: 1 } }, cancelDemand), false,
    'cancelled/incomplete glass demand cannot falsely publish');
  await queue.whenIdle();
});

test('nominal dry Rocket Glass Lighting owner is orbital primary transmission, not method3 relief or specular', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const manifest = readFileSync(new URL('../shaders/webgpu/ray-pass-manifest.js', import.meta.url), 'utf8');
  const rhi = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');

  const lazyStart = app.indexOf('function shouldUseLazyPrimaryTransmission(');
  const lazyEnd = app.indexOf('\nfunction createSceneScope()', lazyStart);
  assert.ok(lazyStart > 0 && lazyEnd > lazyStart);
  const lazyCtx = { URLSearchParams };
  vm.runInNewContext(app.slice(lazyStart, lazyEnd), lazyCtx);
  const lazyArgs = {
    scene: 'earth', precisionQA: false, hostname: 'airengine.tech', search: '',
    capable: true, water: false, stereo: false, compare: false,
  };
  assert.equal(lazyCtx.shouldUseLazyPrimaryTransmission({ ...lazyArgs, rocketMission: false }), true);
  assert.equal(lazyCtx.shouldUseLazyPrimaryTransmission({ ...lazyArgs, rocketMission: true }), true,
    'dry mono Rocket reuses Earth lazy glass deferral (launchpad off until view demand)');
  assert.equal(lazyCtx.shouldUseLazyPrimaryTransmission({
    ...lazyArgs, rocketMission: true, search: '?lazyPrimaryTransmission=0',
  }), false, 'explicit opt-out restores eager Rocket glass');
  assert.equal(lazyCtx.shouldUseLazyPrimaryTransmission({
    ...lazyArgs, rocketMission: true, water: true,
  }), false, 'Rocket+water stays eager');
  assert.equal(lazyCtx.shouldUseLazyPrimaryTransmission({
    scene: 'orbit', rocketMission: false, precisionQA: false, hostname: 'localhost',
    search: '?framePerf=1&lazyPrimaryTransmission=1', capable: true,
    water: false, stereo: false, compare: false,
  }), true, 'existing loopback opt-in still admits non-Earth scenes');
  assert.equal(lazyCtx.shouldUseLazyPrimaryTransmission({
    scene: 'orbit', rocketMission: false, precisionQA: false, hostname: 'airengine.tech',
    search: '?framePerf=1&lazyPrimaryTransmission=1', capable: true,
    water: false, stereo: false, compare: false,
  }), false, 'loopback opt-in never unlocks public hosts');

  assert.match(app, /orbitalRing = sceneMode === 'lab-room' \|\| sceneMode === 'forest'/);
  assert.match(app, /primaryTransmission: Boolean\(orbitalRing\) \|\| waterBodies\.length > 0/);
  assert.match(app, /const lazyPrimaryTransmission = shouldUseLazyPrimaryTransmission\(\{ scene: ACTIVE_SCENE, rocketMission,/);
  assert.match(source, /const reflectionPassOrder = PRO_RENDER_REFLECTION_ORDER\.filter\(id => primaryTransmission \|\| id !== 'glass'\)/);
  assert.match(source, /if \(lazyPrimaryTransmission && passId === 'glass'\) continue/);
  assert.match(source, /for \(const stage of transports\[passId\]\.stages\) await compilePass\(stage\.id/);
  assert.match(rhi, /ensureReflectionPasses\(\)\.catch\(reportReflectionFailure\);/);
  assert.match(rhi, /if \(needed\) requestTransmission\('primary-view-demand'\)/);

  assert.match(manifest, /PRO_RENDER_REFLECTION_ORDER = \['glass', 'specular', 'glossy', 'indirect', 'atmosphere'\]/);
  assert.match(manifest, /id: 'glassLighting', file: 'glass-lighting\.wgsl'/);
  assert.match(manifest, /id: 'glassSolarLighting', file: 'glass-solar-lighting\.wgsl'/);
  const glassBlock = manifest.slice(
    manifest.indexOf('const GLASS_TRANSPORT_STAGES = Object.freeze(['),
    manifest.indexOf('const GLASS_SKY_TRANSPORT_STAGES'),
  );
  assert.ok(glassBlock.indexOf('glassLighting') < glassBlock.indexOf('glassSolarLighting'),
    '223.353 s Glass Lighting precedes Glass Solar in the glass family');

  const helpers = loadRocketReliefDemandHelpers();
  const core = ['trace', 'direct', 'output'];
  const aerial = { aerialFieldProduce: 1 };
  const withoutGlass = helpers.admittedDemand({
    corePassOrder: core,
    activePipelines: { trace: 1, direct: 1, output: 1, specular: 1, specularLighting: 1 },
    aerialFieldEntries: aerial,
  });
  assert.equal(withoutGlass.includes('glass'), false,
    '9caadf0a relief demand does not invent glass from specular/secondary material pipelines');
  assert.equal(withoutGlass.includes('glassLighting'), false);
  const withPublishedGlass = helpers.admittedDemand({
    corePassOrder: core,
    activePipelines: { trace: 1, direct: 1, output: 1, glass: 1 },
    aerialFieldEntries: aerial,
  });
  assert.ok(withPublishedGlass.includes('glass'),
    'already-published glass still widens method3 relief demand (duplicate pair-bank cost possible)');
  const withTransmissionRequest = helpers.admittedDemand({
    corePassOrder: core,
    transmissionRequestedBy: 'primary-view-demand',
    activePipelines: { trace: 1, direct: 1, output: 1 },
    aerialFieldEntries: aerial,
  });
  assert.ok(withTransmissionRequest.includes('glass'),
    'real view demand requests glass onto Rocket relief demand');
});
