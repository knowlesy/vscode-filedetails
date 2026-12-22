// A stand-in for the `vscode` module, just big enough to run the extension under `node --test`.
import * as cp from 'child_process';
import * as path from 'path';
import Module = require('module');

export class Uri {
  constructor(readonly scheme: string, readonly path: string) {}
  static file(p: string) { return new Uri('file', p); }
  static parse(s: string) { const i = s.indexOf(':'); return new Uri(s.slice(0, i), s.slice(i + 1)); }
  get fsPath() { return this.path; }
  toString() { return `${this.scheme}://${this.path}`; }
}

type Handler = (...args: any[]) => any;
const noop = () => ({ dispose() { /* nothing to dispose */ } });

export function createStub() {
  const state = {
    folders: [] as string[],
    config: {} as Record<string, unknown>,
    commands: {} as Record<string, Handler>,
    configListeners: [] as Handler[],
    provider: undefined as any,
    warnings: [] as string[],
    /** Commands passed to child_process.spawn('open', …), which is never really run. */
    opened: [] as string[],
    panels: [] as { posted: any[]; send: Handler }[],
  };
  const webview = () => {
    const w = { posted: [] as any[], send: (() => undefined) as Handler };
    return {
      ...w, cspSource: 'stub:', options: {}, html: '',
      postMessage(m: unknown) { w.posted.push(m); return Promise.resolve(true); },
      onDidReceiveMessage(h: Handler) { w.send = h; return noop(); },
      record: w,
    };
  };
  const input = class { constructor(readonly uri: Uri) {} };
  const vscode = {
    Uri, FileType: { Directory: 2 }, ViewColumn: { Active: -1 },
    ColorThemeKind: { Light: 1, HighContrastLight: 4 },
    TabInputText: input, TabInputCustom: class {}, TabInputNotebook: class {}, TabInputTextDiff: class {}, TabInputNotebookDiff: class {},
    window: {
      registerWebviewViewProvider: (_id: string, p: unknown) => { state.provider = p; return noop(); },
      onDidChangeActiveTextEditor: noop, onDidChangeActiveColorTheme: noop,
      tabGroups: { onDidChangeTabs: noop, onDidChangeTabGroups: noop, activeTabGroup: {} },
      activeColorTheme: { kind: 2 },
      showWarningMessage: async (m: string) => { state.warnings.push(m); return undefined; },
      showInformationMessage: async () => undefined, showErrorMessage: async () => undefined,
      createWebviewPanel: () => { const w = webview(); state.panels.push(w.record); return { webview: w }; },
    },
    commands: {
      registerCommand: (id: string, h: Handler) => { state.commands[id] = h; return noop(); },
      executeCommand: async () => undefined,
    },
    workspace: {
      textDocuments: [], onDidSaveTextDocument: noop,
      onDidChangeConfiguration: (h: Handler) => { state.configListeners.push(h); return noop(); },
      getConfiguration: (section: string) => ({ get: (k: string, d: unknown) => state.config[`${section}.${k}`] ?? d }),
      get workspaceFolders() { return state.folders.map(f => ({ uri: Uri.file(f), name: path.basename(f) })); },
      getWorkspaceFolder: (u: Uri) => {
        const f = state.folders.find(x => u.fsPath === x || u.fsPath.startsWith(x + path.sep));
        return f && { uri: Uri.file(f), name: path.basename(f) };
      },
    },
    languages: { onDidChangeDiagnostics: noop, getDiagnostics: () => [] },
    extensions: { all: [], onDidChange: noop },
    env: { clipboard: { writeText: async () => undefined }, openExternal: async () => true },
  };

  /** Loads the extension's entry file with this stub, activates it and opens the Details view. */
  const start = async (entry: string) => {
    const load = (Module as any)._load;
    (Module as any)._load = (id: string, ...rest: unknown[]) => (id === 'vscode' ? vscode : load(id, ...rest));
    const realSpawn = cp.spawn;
    (cp as any).spawn = (cmd: string, args: string[], opts: cp.SpawnOptions) => {
      if (cmd !== 'open') { return realSpawn(cmd, args, opts); }
      state.opened.push(args[0]);
      return { on() { /* never fails */ }, unref() { /* not a real process */ } };
    };
    require(entry).activate({ subscriptions: [] });
    const w = webview();
    state.provider.resolveWebviewView({ webview: w, visible: true, show() { /* always shown */ }, onDidChangeVisibility: noop, onDidDispose: noop });
    return w.record;
  };
  return { state, start };
}

/** Text of a rendered row's value, or undefined when there is no such row. */
export function rowValue(html: string, label: string): string | undefined {
  const at = html.indexOf(`>${label}</span>`);
  return at < 0 ? undefined : /<(?:span|button)[^>]*>([^<]*)</.exec(html.slice(at + label.length + 8))?.[1];
}
