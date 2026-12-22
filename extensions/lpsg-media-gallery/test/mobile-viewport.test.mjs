import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const mobile = fs.readFileSync(new URL('../src/45-mobile-first.part.js', import.meta.url), 'utf8');

function fixture({ viewport = true, mobileProfile = true } = {}) {
  const frames = new Map(), vars = new Map(), styles = [];
  const win = new EventTarget();
  const visual = new EventTarget();
  Object.assign(visual, {width: 390, height: 844, offsetLeft: 0, offsetTop: 0, scale: 1});
  let seq = 0;
  Object.assign(win, {innerWidth: 390, visualViewport: viewport ? visual : undefined,
    requestAnimationFrame: fn => { frames.set(++seq, fn); return seq; },
    cancelAnimationFrame: id => frames.delete(id)});
  const classes = new Set(['pg-visible', ...(mobileProfile ? ['pg-mobile-profile'] : [])]);
  const container = new EventTarget();
  const doc = {body: {}, activeElement: null};
  const search = makeSheet('search'), downloads = makeSheet('downloads');
  const dockSearch = makeControl(), dockDownloads = makeControl();
  function makeControl() {
    return {value: '', rect: {top: 50, bottom: 98},
      focus(options) { this.focusOptions = options; doc.activeElement = this; container.dispatchEvent(new Event('focusin')); },
      blur() { doc.activeElement = null; container.dispatchEvent(new Event('focusout')); },
      getBoundingClientRect() { return this.rect; },
      closest() { return this.sheet && !this.sheet.hidden ? this.sheet : null; }};
  }
  function makeSheet(kind) {
    const controls = {query: makeControl(), close: makeControl(), sort: makeControl()};
    const names = new Set();
    const sheet = {hidden: true, controls, scrollTop: 0, rect: {top: 20, bottom: 320},
      attributes: new Map(), setAttribute(k,v) { this.attributes.set(k,v); },
      classList: {add: name => names.add(name), remove: name => names.delete(name)},
      contains: node => Object.values(controls).includes(node),
      getBoundingClientRect() { return this.rect; }, querySelectorAll: () => [],
      querySelector(selector) {
        if (kind === 'search') {
          if (selector === '#pg-mf-query') return controls.query;
          if (selector === '#pg-mf-sort') return controls.sort;
          if (selector === '[data-mf-close=search]') return controls.close;
        } else if (selector === 'button') return controls.close;
        return null;
      }};
    Object.values(controls).forEach(control => control.sheet = sheet);
    return sheet;
  }
  Object.assign(container, {isConnected: true,
    classList: {contains: name => classes.has(name), add: name => classes.add(name), remove: name => classes.delete(name)},
    style: {setProperty: (k,v) => vars.set(k,v), getPropertyValue: k => vars.get(k) || '', removeProperty: k => vars.delete(k)},
    appendChild: node => styles.push(node), contains: node => node === search || node === downloads});
  Object.assign(doc, {
    getElementById: id => ({'pg-mf-search':search,'pg-mf-downloads':downloads,'pg-container':container}[id] || null),
    querySelector: selector => selector.includes("'search'") ? dockSearch : selector.includes("'downloads'") ? dockDownloads : null,
    createElement: () => ({textContent: '', removed:false, remove() { this.removed = true; }})});
  let observer;
  class Observer {
    constructor(callback) { this.callback = callback; this.disconnected = false; observer = this; }
    observe() {}
    disconnect() { this.disconnected = true; }
  }
  const context = {window: win, document: doc, MutationObserver: Observer, Event,
    preferences: {getItem: () => null}, state: {gallerySearch:'existing',gallerySort:'scan',pageFilter:'all',zipRunning:false},
    getAllMedia: () => [], getFilteredMedia: () => [], getThreadCacheId: () => 'fixture'};
  vm.runInNewContext(mobile + '\n;globalThis.api = {mobileInstallViewport,mobileOpenSearch,mobileCloseSearch,mobileShowDownloads,mobileHideDownloads};', context);
  context.api.mobileInstallViewport(container);
  return {win, visual, container, doc, frames, vars, styles, classes, observer, search, downloads, dockSearch, dockDownloads, api:context.api,
    flush() { const pending = [...frames.values()]; frames.clear(); pending.forEach(fn=>fn()); },
    updateViewport(values, type='resize') { Object.assign(visual, values); visual.dispatchEvent(new Event(type)); },
    changeClass(name, on) { const oldValue = [...classes].join(' '); on ? classes.add(name) : classes.delete(name); observer.callback([{target:container,type:'attributes',oldValue}]); },
    detach() { container.isConnected=false; observer.callback([{target:doc.body,type:'childList'}]); }};
}

const height = '--pg-mf-vp-height', width = '--pg-mf-vp-width', top = '--pg-mf-vp-top';

test('viewport updates are frame-coalesced and follow keyboard, offset and recovery', () => {
  const f = fixture();
  assert.equal(f.vars.get(height), '844px');
  f.updateViewport({height:300,offsetTop:40});
  f.updateViewport({height:280,offsetTop:50}, 'scroll');
  assert.equal(f.frames.size, 1);
  f.flush();
  assert.equal(f.vars.get(height), '280px');
  assert.equal(f.vars.get(top), '50px');
  f.updateViewport({height:844,offsetTop:0}); f.flush();
  assert.equal(f.vars.get(height), '844px');
  assert.equal(f.vars.get(top), '0px');
});

test('invalid visual viewport dimensions fall back and zoom does not reflow', () => {
  const f=fixture();
  f.updateViewport({scale:2,height:422,width:195,offsetTop:90}); f.flush();
  assert.equal(f.vars.get(height),'844px');
  assert.equal(f.vars.get(width),'390px');
  f.updateViewport({scale:1,height:0}); f.flush();
  assert.equal(f.vars.size,0);
  f.updateViewport({height:844,width:390,offsetTop:0}); f.flush();
  assert.equal(f.vars.get(height),'844px');
  f.win.innerWidth=844;
  f.updateViewport({height:390,width:844,scale:0.8});
  f.win.dispatchEvent(new Event('orientationchange')); f.flush();
  assert.equal(f.vars.get(height),'390px');
  assert.equal(f.vars.get(width),'844px');
});

test('no visual viewport API uses feature-gated CSS fallback, desktop geometry is untouched', () => {
  const f=fixture({viewport:false});
  assert.equal(f.vars.size,0);
  assert.ok(f.classes.has('pg-mf-viewport'));
  assert.match(f.styles[0].textContent,/height: var\(--pg-mf-vp-height, 100vh\)/);
  assert.match(f.styles[0].textContent,/@supports \(height: 100dvh\)/);
  const d=fixture({mobileProfile:false});
  assert.equal(d.vars.size,0);
  assert.ok(!d.classes.has('pg-mf-viewport'));
  d.changeClass('pg-mobile-profile',true); d.flush();
  assert.equal(d.vars.get(height),'844px');
  d.changeClass('pg-mobile-profile',false); d.flush();
  assert.equal(d.vars.size,0);
});

test('search opens without keyboard, focuses only the active sheet and restores focus on close', () => {
  const f=fixture();
  f.api.mobileOpenSearch(); f.flush();
  assert.equal(f.search.controls.query.value,'existing');
  assert.equal(f.doc.activeElement,f.search.controls.close);
  assert.equal(f.doc.activeElement.focusOptions.preventScroll,true);
  f.search.controls.query.rect={top:340,bottom:388};
  f.search.controls.query.focus(); f.flush();
  assert.equal(f.search.scrollTop,80);
  f.api.mobileShowDownloads(); f.flush();
  assert.equal(f.search.hidden,true);
  assert.equal(f.downloads.hidden,false);
  assert.equal(f.doc.activeElement,f.downloads.controls.close);
  f.api.mobileHideDownloads(); f.flush();
  assert.equal(f.doc.activeElement,f.dockDownloads);
  f.api.mobileOpenSearch(); f.api.mobileCloseSearch(); f.flush();
  assert.equal(f.doc.activeElement,f.dockSearch);
});

test('gallery close and debug transitions release editable focus; detach cancels pending frames', () => {
  const f=fixture();
  f.api.mobileOpenSearch();f.search.controls.query.focus();
  f.changeClass('pg-debug-only',true); f.flush();
  assert.equal(f.search.hidden,true);
  assert.equal(f.doc.activeElement,null);
  assert.equal(f.vars.size,0);
  f.changeClass('pg-debug-only',false); f.flush();
  f.api.mobileOpenSearch();f.search.controls.query.focus();
  f.changeClass('pg-visible',false); f.flush();
  assert.equal(f.search.hidden,true);
  assert.equal(f.doc.activeElement,null);
  f.updateViewport({height:300});
  assert.equal(f.frames.size,1);
  f.detach();
  assert.equal(f.frames.size,0);
  assert.equal(f.vars.size,0);
  assert.equal(f.observer.disconnected,true);
  assert.equal(f.styles[0].removed,true);
  f.updateViewport({height:200}); f.win.dispatchEvent(new Event('resize'));
  assert.equal(f.frames.size,0);
});
