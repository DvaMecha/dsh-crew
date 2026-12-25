// A tiny dependency-free React-ish renderer used only by UI regression tests.
// It supports the hooks and host props the Crew client components use:
// useState / useEffect / useRef / useMemo / useCallback, function components,
// fragments, props.onClick / onChange / onKeyDown and window keydown listeners.
// It is intentionally not a general React replacement.
export function createMiniRenderer() {
  const windowListeners = new Map();
  const fakeWindow = {
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = windowListeners.get(type) || [];
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
    dispatchEvent(event) {
      const type = event && event.type;
      if (!type) return true;
      for (const fn of [...(windowListeners.get(type) || [])]) {
        try { fn(event); } catch { /* tests observe effects, not synthetic listener errors */ }
      }
      return true;
    },
    clearInterval,
    setInterval,
    setTimeout,
    clearTimeout,
  };
  const fakeDocument = {
    activeElement: { focus() {} },
    visibilityState: 'visible',
    addEventListener() {},
    removeEventListener() {},
  };
  let currentInstance = null;
  let hookIndex = 0;
  let root = null;
  let lastVnode = null;
  let pendingEffects = [];
  let flushDepth = 0;
  const FRAGMENT = Symbol('Fragment');

  function createElement(type, config, ...children) {
    const props = { ...(config || {}) };
    if (children.length === 1) props.children = children[0];
    else if (children.length > 1) props.children = children;
    return { type, key: props.key, props };
  }

  function useState(initial) {
    const inst = currentInstance;
    const i = hookIndex++;
    if (!inst || !inst.hooks) throw new Error('useState outside component');
    if (!inst.hooks[i]) {
      inst.hooks[i] = { state: typeof initial === 'function' ? initial() : initial, setter: null };
      const hook = inst.hooks[i];
      hook.setter = action => {
        if (inst.unmounted) return;
        const next = typeof action === 'function' ? action(hook.state) : action;
        if (Object.is(next, hook.state)) return;
        hook.state = next;
        rerender();
      };
    }
    return [inst.hooks[i].state, inst.hooks[i].setter];
  }

  function useRef(initial) {
    const inst = currentInstance;
    const i = hookIndex++;
    if (!inst.hooks[i]) inst.hooks[i] = { current: initial };
    return inst.hooks[i];
  }

  function depsChanged(prev, next) {
    if (next === undefined) return true;
    if (!prev || prev.length !== next.length) return true;
    return next.some((v, i) => !Object.is(v, prev[i]));
  }

  function useEffect(fn, deps) {
    const inst = currentInstance;
    const i = hookIndex++;
    if (!inst.hooks[i]) inst.hooks[i] = { cleanup: null, deps: undefined, version: 0 };
    const hook = inst.hooks[i];
    if (depsChanged(hook.deps, deps)) {
      hook.deps = deps;
      hook.version += 1;
      pendingEffects.push({ inst, hook, fn, version: hook.version });
    }
  }

  function useMemo(factory, deps) {
    const inst = currentInstance;
    const i = hookIndex++;
    const hook = inst.hooks[i];
    if (!hook || depsChanged(hook.deps, deps)) {
      const value = factory();
      inst.hooks[i] = { value, deps };
      return value;
    }
    return hook.value;
  }

  function useCallback(fn, deps) {
    return useMemo(() => fn, deps);
  }

  class Component {
    constructor(props) { this.props = props; }
    setState() {}
    forceUpdate() {}
  }
  const React = {
    createElement, Fragment: FRAGMENT, useState, useEffect, useRef, useMemo, useCallback,
    useLayoutEffect: useEffect,
    Component, PureComponent: Component,
  };

  function flattenChildren(children, out) {
    if (children === null || children === undefined || children === false || children === true) return out;
    if (Array.isArray(children)) {
      for (const child of children) flattenChildren(child, out);
      return out;
    }
    out.push(children);
    return out;
  }

  function focusableHost(inst) {
    return inst && inst.kind === 'host' && ['input', 'textarea', 'select', 'button'].includes(inst.type)
      && !(inst.type === 'input' && inst.props.type === 'file');
  }

  function hostQuerySelector(inst, selector) {
    if (selector.includes('input:not([type=file])')) {
      for (const child of inst.children || []) {
        if (focusableHost(child)) return child;
        const nested = hostQuerySelector(child, selector);
        if (nested) return nested;
      }
    }
    return null;
  }

  function hostFocus() {
    fakeDocument.activeElement = this;
  }

  function makeHost(type, props) {
    const node = {
      kind: 'host', type, props, children: [],
      focus: hostFocus,
      querySelector(selector) { return hostQuerySelector(node, selector); },
    };
    return node;
  }

  function unmount(inst) {
    if (!inst) return;
    if (inst.kind === 'comp') {
      inst.unmounted = true;
      for (const hook of inst.hooks || []) {
        if (hook && typeof hook.cleanup === 'function') {
          try { hook.cleanup(); } catch (e) { /* ignore test cleanup errors */ }
          hook.cleanup = null;
        }
      }
      unmount(inst.child);
    } else if (inst.kind === 'frag') {
      for (const child of inst.children || []) unmount(child);
    } else if (inst.kind === 'host') {
      if (inst.props && inst.props.ref && typeof inst.props.ref === 'object') {
        try { inst.props.ref.current = null; } catch (e) { /* ignore */ }
      }
      for (const child of inst.children || []) unmount(child);
    }
  }

  function renderNode(vnode, old) {
    if (vnode === null || vnode === undefined || typeof vnode === 'boolean') {
      unmount(old);
      return null;
    }
    if (typeof vnode === 'string' || typeof vnode === 'number') {
      if (old && old.kind === 'text') { old.text = String(vnode); return old; }
      unmount(old);
      return { kind: 'text', text: String(vnode) };
    }
    if (Array.isArray(vnode)) {
      const next = [];
      for (let i = 0; i < vnode.length; i++) next.push(renderNode(vnode[i], old && old.kind === 'list' ? old.children[i] : null));
      return { kind: 'list', children: next };
    }
    const { type, props } = vnode;
    if (type === FRAGMENT) {
      let inst;
      if (old && old.kind === 'frag') inst = old;
      else { unmount(old); inst = { kind: 'frag', type, props, children: [] }; }
      inst.props = props;
      const nextChildren = [];
      const raw = flattenChildren(props.children, []);
      for (let i = 0; i < raw.length; i++) {
        nextChildren.push(renderNode(raw[i], old && old.kind === 'frag' ? old.children[i] : null));
      }
      if (old && old.kind === 'frag' && old.children.length > raw.length) {
        for (let i = raw.length; i < old.children.length; i++) unmount(old.children[i]);
      }
      inst.children = nextChildren;
      return inst;
    }
    if (typeof type === 'function') {
      let inst;
      if (old && old.kind === 'comp' && old.type === type) inst = old;
      else { unmount(old); inst = { kind: 'comp', type, props, hooks: [], child: null, unmounted: false }; }
      inst.props = props;
      const prevInst = currentInstance; const prevIndex = hookIndex;
      currentInstance = inst; hookIndex = 0;
      let out;
      try { out = type(props); }
      finally { currentInstance = prevInst; hookIndex = prevIndex; }
      inst.child = renderNode(out, inst.child);
      return inst;
    }
    if (typeof type === 'string') {
      let inst;
      if (old && old.kind === 'host' && old.type === type) inst = old;
      else { unmount(old); inst = makeHost(type, props); }
      inst.props = props;
      if (props && props.ref && typeof props.ref === 'object') { try { props.ref.current = inst; } catch (e) { /* ignore */ } }
      const raw = flattenChildren(props.children, []);
      const nextChildren = [];
      for (let i = 0; i < raw.length; i++) nextChildren.push(renderNode(raw[i], old && old.kind === 'host' ? old.children[i] : null));
      if (old && old.kind === 'host' && old.children.length > raw.length) {
        for (let i = raw.length; i < old.children.length; i++) unmount(old.children[i]);
      }
      inst.children = nextChildren.filter(Boolean);
      return inst;
    }
    return null;
  }

  function flushEffects() {
    let guard = 0;
    while (pendingEffects.length) {
      if (++guard > 30) throw new Error('effect loop exceeded');
      const queue = pendingEffects; pendingEffects = [];
      for (const item of queue) {
        if (item.inst.unmounted) continue;
        const hook = item.hook;
        if (hook.version !== item.version) continue;
        if (typeof hook.cleanup === 'function') {
          try { hook.cleanup(); } catch (e) { /* ignore */ }
          hook.cleanup = null;
        }
        const result = item.fn();
        hook.cleanup = typeof result === 'function' ? result : null;
      }
    }
  }

  function mount(vnode) {
    if (root) unmount(root);
    lastVnode = vnode;
    pendingEffects = [];
    root = renderNode(vnode, null);
    flushEffects();
    return api;
  }

  function rerender() {
    if (!root) return;
    pendingEffects = [];
    root = renderNode(lastVnode, root);
    flushEffects();
  }

  function walk(inst, visitor) {
    if (!inst) return;
    if (Array.isArray(inst)) { for (const x of inst) walk(x, visitor); return; }
    if (inst.kind === 'list' || inst.kind === 'frag') { for (const child of inst.children || []) walk(child, visitor); return; }
    visitor(inst);
    if (inst.kind === 'host') for (const child of inst.children || []) walk(child, visitor);
    else if (inst.kind === 'comp') walk(inst.child, visitor);
  }

  function allHosts(predicate) {
    const out = [];
    walk(root, inst => { if (inst.kind === 'host' && (!predicate || predicate(inst))) out.push(inst); });
    return out;
  }

  function textOf(inst) {
    if (!inst) return '';
    if (inst.kind === 'text') return inst.text;
    if (inst.kind === 'list' || inst.kind === 'frag') return (inst.children || []).map(textOf).join('');
    if (inst.kind === 'host') return (inst.children || []).map(textOf).join('');
    if (inst.kind === 'comp') return textOf(inst.child);
    return '';
  }

  function makeEvent(extra) {
    const e = { defaultPrevented: false, propagationStopped: false, ...extra };
    e.preventDefault = () => { e.defaultPrevented = true; };
    e.stopPropagation = () => { e.propagationStopped = true; };
    return e;
  }

  const api = { React, fakeWindow, fakeDocument, FRAGMENT, mount, rerender, allHosts, textOf, walk };
  api.root = () => root;
  api.find = predicate => allHosts(predicate)[0] || null;
  api.button = label => api.find(n => n.type === 'button' && textOf(n).trim() === label);
  api.buttonContaining = text => api.find(n => n.type === 'button' && textOf(n).includes(text));
  api.input = ariaLabel => api.find(n => (n.type === 'input' || n.type === 'textarea' || n.type === 'select') && n.props['aria-label'] === ariaLabel);
  api.click = async node => {
    if (!node) throw new Error('click target missing');
    const result = node.props.onClick && node.props.onClick(makeEvent({ target: node, currentTarget: node }));
    if (result && typeof result.then === 'function') await result;
    flushEffects();
    return result;
  };
  api.change = (node, value) => {
    if (!node) throw new Error('change target missing');
    const result = node.props.onChange && node.props.onChange(makeEvent({ target: { ...node, value, files: [] }, currentTarget: node }));
    flushEffects();
    return result;
  };
  api.keyDown = (node, key, options = {}) => {
    if (!node) throw new Error('key target missing');
    const nativeEvent = { isComposing: Boolean(options.isComposing), keyCode: options.keyCode || 0 };
    const result = node.props.onKeyDown && node.props.onKeyDown(makeEvent({ key, keyCode: options.keyCode || 0, isComposing: Boolean(options.isComposing), nativeEvent, target: node, currentTarget: node }));
    flushEffects();
    return result;
  };
  api.windowKeyDown = key => {
    const list = [...(windowListeners.get('keydown') || [])];
    for (const fn of list) {
      const result = fn(makeEvent({ key }));
      if (result && typeof result.then === 'function') return result;
    }
    return undefined;
  };
  api.windowListenerCount = type => (windowListeners.get(type) || []).length;
  return api;
}
