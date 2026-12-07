// Keyboard-driven (vim-like) file browser shown in a modal <dialog>.
//
//   j/k move · gg/G first/last · l/Enter open file or expand folder
//   h collapse folder or go to parent · a new file · r reload · q/Esc close

import { closeOnBackdropClick, messageOf, requireElement } from './dom.ts';
import { parentOf, toDocumentPath } from './paths.ts';

interface TreeNode {
  dirs: Map<string, TreeNode>;
  /** Full paths of the files directly in this folder. */
  files: string[];
}

/** A visible row of the browser. */
type Item =
  | { type: 'dir'; path: string; name: string; depth: number; expanded: boolean }
  | { type: 'file'; path: string; name: string; depth: number };

const emptyNode = (): TreeNode => ({ dirs: new Map(), files: [] });

function buildTree(paths: readonly string[]): TreeNode {
  const root = emptyNode();
  for (const filePath of paths) {
    const folders = filePath.split('/').slice(0, -1);
    let node = root;
    for (const folder of folders) {
      let child = node.dirs.get(folder);
      if (!child) {
        child = emptyNode();
        node.dirs.set(folder, child);
      }
      node = child;
    }
    node.files.push(filePath);
  }
  return root;
}

export interface FileBrowserOptions {
  /** Returns all file paths. */
  list: () => Promise<string[]>;
  onOpen: (path: string) => void;
  /** Rejects with an Error whose message is shown in the browser. */
  onCreate: (path: string) => Promise<void>;
}

export class FileBrowser {
  readonly dialog: HTMLDialogElement;
  readonly list: FileBrowserOptions['list'];
  readonly onOpen: FileBrowserOptions['onOpen'];
  readonly onCreate: FileBrowserOptions['onCreate'];

  readonly listElement: HTMLUListElement;
  readonly form: HTMLFormElement;
  readonly input: HTMLInputElement;
  readonly message: HTMLParagraphElement;

  tree = emptyNode();
  /** Paths of the expanded folders. */
  expanded = new Set<string>();
  items: Item[] = [];
  selected = 0;
  /** A first `g` was pressed; a second one jumps to the top. */
  pendingG = false;

  constructor(dialog: HTMLDialogElement, { list, onOpen, onCreate }: FileBrowserOptions) {
    this.dialog = dialog;
    this.list = list;
    this.onOpen = onOpen;
    this.onCreate = onCreate;

    this.listElement = requireElement('.file-list', HTMLUListElement, dialog);
    this.form = requireElement('.file-create', HTMLFormElement, dialog);
    this.input = requireElement('input', HTMLInputElement, this.form);
    this.message = requireElement('.file-message', HTMLParagraphElement, dialog);

    dialog.addEventListener('keydown', (event) => this.handleKey(event));
    dialog.addEventListener('cancel', (event) => {
      // Esc while typing a new name only closes the input, not the dialog.
      if (!this.form.hidden) {
        event.preventDefault();
        this.hideCreate();
      }
    });
    closeOnBackdropClick(dialog);
    this.form.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.submitCreate();
    });
  }

  /** Opens the dialog with `currentPath` selected and its folders expanded. */
  async show(currentPath: string | null = null): Promise<void> {
    if (currentPath) {
      for (let dir = parentOf(currentPath); dir; dir = parentOf(dir)) this.expanded.add(dir);
    }
    await this.reload(currentPath ?? undefined);
    this.hideCreate();
    if (!this.dialog.open) this.dialog.showModal();
    this.listElement.focus();
  }

  close(): void {
    this.dialog.close();
  }

  async reload(selectPath = this.items[this.selected]?.path): Promise<void> {
    this.showMessage('');
    try {
      this.tree = buildTree(await this.list());
    } catch (error) {
      this.showMessage(`Não foi possível listar /docs: ${messageOf(error)}`, true);
    }
    this.render(selectPath);
  }

  /** Flattens the tree into the visible rows (children of expanded folders only). */
  flatten(): Item[] {
    const items: Item[] = [];
    const byName = (a: string, b: string) => a.localeCompare(b);
    const walk = (node: TreeNode, prefix: string, depth: number) => {
      for (const [name, child] of [...node.dirs].sort(([a], [b]) => byName(a, b))) {
        const path = prefix ? `${prefix}/${name}` : name;
        const expanded = this.expanded.has(path);
        items.push({ type: 'dir', path, name, depth, expanded });
        if (expanded) walk(child, path, depth + 1);
      }
      for (const path of [...node.files].sort(byName)) {
        items.push({ type: 'file', path, name: path.slice(path.lastIndexOf('/') + 1), depth });
      }
    };
    walk(this.tree, '', 0);
    return items;
  }

  render(selectPath?: string): void {
    this.items = this.flatten();
    const index = this.items.findIndex((item) => item.path === selectPath);
    if (index >= 0) this.selected = index;
    this.selected = Math.min(Math.max(this.selected, 0), Math.max(this.items.length - 1, 0));

    if (this.items.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.textContent = 'Nenhum arquivo .md ou .txt. Pressione "a" para criar um.';
      this.listElement.replaceChildren(empty);
      return;
    }

    this.listElement.replaceChildren(
      ...this.items.map((item, i) => {
        const row = document.createElement('li');
        row.className = `file-row file-row-${item.type}`;
        row.style.paddingLeft = `${0.75 + item.depth * 1.25}rem`;
        row.textContent =
          item.type === 'dir' ? `${item.expanded ? '▾' : '▸'} ${item.name}/` : item.name;
        row.setAttribute('role', 'option');
        if (i === this.selected) row.setAttribute('aria-selected', 'true');
        row.addEventListener('click', () => {
          this.selected = i;
          this.activate();
        });
        return row;
      }),
    );
    this.listElement.children[this.selected]?.scrollIntoView({ block: 'nearest' });
  }

  select(index: number): void {
    this.selected = index;
    this.render();
  }

  /** Enter / l / click: open a file, or expand (then step into) a folder. */
  activate(): void {
    const item = this.items[this.selected];
    if (!item) return;
    if (item.type === 'file') {
      this.close();
      this.onOpen(item.path);
    } else if (!item.expanded) {
      this.expanded.add(item.path);
      this.render(item.path);
    } else if ((this.items[this.selected + 1]?.depth ?? -1) > item.depth) {
      this.select(this.selected + 1);
    }
  }

  /** h: collapse an expanded folder, otherwise jump to the parent folder. */
  collapseOrParent(): void {
    const item = this.items[this.selected];
    if (!item) return;
    if (item.type === 'dir' && item.expanded) {
      this.expanded.delete(item.path);
      this.render(item.path);
      return;
    }
    const parent = parentOf(item.path);
    if (parent) this.render(parent);
  }

  handleKey(event: KeyboardEvent): void {
    if (!this.form.hidden || event.ctrlKey || event.metaKey || event.altKey) return;

    const last = this.items.length - 1;
    const wasPendingG = this.pendingG;
    this.pendingG = false;

    const down = () => this.select(Math.min(this.selected + 1, last));
    const up = () => this.select(Math.max(this.selected - 1, 0));
    const actions = new Map<string, () => void>([
      ['j', down],
      ['ArrowDown', down],
      ['k', up],
      ['ArrowUp', up],
      ['G', () => this.select(last)],
      [
        'g',
        () => {
          if (wasPendingG) this.select(0);
          else this.pendingG = true;
        },
      ],
      ['l', () => this.activate()],
      ['ArrowRight', () => this.activate()],
      ['Enter', () => this.activate()],
      ['h', () => this.collapseOrParent()],
      ['ArrowLeft', () => this.collapseOrParent()],
      ['a', () => this.showCreate()],
      ['r', () => void this.reload()],
      ['q', () => this.close()],
    ]);

    const action = actions.get(event.key);
    if (action) {
      event.preventDefault();
      action();
    }
  }

  showCreate(): void {
    const item = this.items[this.selected];
    const folder = !item ? '' : item.type === 'dir' ? item.path : parentOf(item.path);
    this.showMessage('');
    this.form.hidden = false;
    this.input.value = folder ? `${folder}/` : '';
    this.input.focus();
    this.input.setSelectionRange(this.input.value.length, this.input.value.length);
  }

  hideCreate(): void {
    this.form.hidden = true;
    this.listElement.focus();
  }

  async submitCreate(): Promise<void> {
    const path = toDocumentPath(this.input.value);
    if (!path) {
      this.showMessage('Informe um nome de arquivo.', true);
      return;
    }
    try {
      await this.onCreate(path);
      this.form.hidden = true;
      this.close();
    } catch (error) {
      this.showMessage(messageOf(error), true);
      this.input.focus();
    }
  }

  showMessage(text: string, isError = false): void {
    this.message.textContent = text;
    this.message.hidden = !text;
    this.message.dataset.kind = isError ? 'error' : 'info';
  }
}
