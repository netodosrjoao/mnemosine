import type { Text } from '@codemirror/state';
import type { DocumentFile } from '../shared/api.ts';
import { ConflictError, createFile, listFiles, readFile, saveFile, uploadImage } from './api.ts';
import { messageOf, requireElement } from './dom.ts';
import { createEditor } from './editor.ts';
import { FileBrowser } from './file-browser.ts';
import { isMarkdownPath, resolveImageUrl, timestampName, today, toDocumentPath } from './paths.ts';
import { SettingsDialog } from './settings-dialog.ts';
import { applySettings, DEFAULTS, fetchSettings } from './settings.ts';

const fileBrowserDialog = requireElement('#file-browser', HTMLDialogElement);
const settingsDialogElement = requireElement('#settings', HTMLDialogElement);
const filesButton = requireElement('#files-button', HTMLButtonElement);
const saveButton = requireElement('#save-button', HTMLButtonElement);
const settingsButton = requireElement('#settings-button', HTMLButtonElement);
const fileName = requireElement('#file-name', HTMLElement);
const statusText = requireElement('#status', HTMLElement);
const startPage = requireElement('#start', HTMLElement);
const startMessage = requireElement('#start-message', HTMLElement);

interface CurrentDocument {
  /** Path relative to /docs. */
  path: string;
  /** Modification time when loaded or last saved. */
  mtimeMs: number;
}

let current: CurrentDocument | null = null;

const editor = createEditor(requireElement('#editor', HTMLElement), {
  statusBar: requireElement('#status-bar', HTMLElement),
  resolveImageUrl: (src) => resolveImageUrl(src, current?.path),
  onImageFiles: (files, pos, source) => void insertImages(files, pos, source),
  onChange: () => updateStatusBar(),
  commands: {
    write: () => void save(),
    writeQuit: () =>
      void save().then((saved) => {
        if (saved) closeFile();
      }),
    edit: (input) => {
      const path = toDocumentPath(input);
      if (path) void openFile(path);
      else setStatus('Uso: :e <caminho>', 'error');
    },
    quit: () => closeFile(),
    explore: () => void showFileBrowser(),
    settings: () => settingsDialog.show(),
  },
});

const fileBrowser = new FileBrowser(fileBrowserDialog, {
  list: listFiles,
  onOpen: (path) => void openFile(path),
  onCreate: (path) => createAndOpen(path),
});

// Document as last loaded or saved. Comparing CodeMirror Text objects avoids
// serializing the whole document on every keystroke.
let savedDoc: Text = editor.getDoc();

const isDirty = () => current !== null && !editor.getDoc().eq(savedDoc);

/** Shows a message in the status bar (editor) or below the shortcuts (start page). */
function setStatus(message: string, kind: 'info' | 'error' = 'info'): void {
  for (const element of [statusText, startMessage]) {
    element.textContent = message;
    element.dataset.kind = kind;
  }
}

// The editor is only shown with a file open; otherwise the start page is, so
// nothing can be typed into a document that does not exist.
const isStartView = () => document.body.dataset.view === 'start';

function showStartPage(): void {
  current = null;
  editor.setContent('');
  savedDoc = editor.getDoc();
  document.body.dataset.view = 'start';
  updateStatusBar();
  setStatus('');
  startPage.focus();
}

function closeFile(): void {
  if (confirmDiscard()) showStartPage();
}

/** Where focus goes when a dialog closes: the editor, or the start page. */
function restoreFocus(): void {
  if (isStartView()) startPage.focus();
  else editor.focus();
}

function updateStatusBar(): void {
  fileName.textContent = current
    ? `${isDirty() ? '● ' : ''}${current.path}`
    : 'Nenhum arquivo aberto';
  saveButton.disabled = !isDirty();
}

function confirmDiscard(): boolean {
  return !isDirty() || confirm('Há alterações não salvas. Descartar e continuar?');
}

const settingsDialog = new SettingsDialog(settingsDialogElement, {
  initial: { ...DEFAULTS },
  onApply: () => editor.refresh(),
  onError: (error) => setStatus(`Falha ao salvar configurações: ${messageOf(error)}`, 'error'),
});

async function loadInitialSettings(): Promise<void> {
  try {
    const settings = await fetchSettings();
    applySettings(settings);
    settingsDialog.setSettings(settings);
    editor.refresh();
  } catch (error) {
    console.error(error);
    setStatus(`Não foi possível carregar configurações: ${messageOf(error)}`, 'error');
  }
}

async function insertImages(files: File[], pos: number, source: 'paste' | 'drop'): Promise<void> {
  if (!current) {
    setStatus('Abra um arquivo antes de inserir imagens.', 'error');
    return;
  }
  if (!isMarkdownPath(current.path)) {
    setStatus('Imagens só podem ser inseridas em arquivos Markdown.', 'error');
    return;
  }
  const documentPath = current.path;
  setStatus(files.length > 1 ? `Enviando ${files.length} imagens…` : 'Enviando imagem…');
  try {
    const links = [];
    for (const file of files) {
      // Clipboard images are always "image.png", so pasted ones get a timestamp.
      const name = source === 'paste' ? timestampName() : file.name;
      const { relative } = await uploadImage(documentPath, file, name);
      links.push(`![](${relative})`);
    }
    // The user may have switched files while uploading.
    if (current?.path !== documentPath) {
      setStatus(`Imagens salvas, mas o arquivo mudou: insira-as em ${documentPath}.`, 'error');
      return;
    }
    editor.insertAt(pos, links.join('\n'));
    setStatus(links.length > 1 ? `${links.length} imagens inseridas.` : 'Imagem inserida.');
  } catch (error) {
    console.error(error);
    setStatus(`Falha ao enviar imagem: ${messageOf(error)}`, 'error');
  }
}

function showFileBrowser(): Promise<void> {
  return fileBrowser.show(current?.path ?? null);
}

function loadDocument({ path, content, mtimeMs }: DocumentFile): void {
  current = { path, mtimeMs };
  // Show the editor before filling it, so CodeMirror measures a visible layout.
  document.body.dataset.view = 'editor';
  editor.setContent(content, { markdown: isMarkdownPath(path) });
  savedDoc = editor.getDoc();
  editor.refresh();
  updateStatusBar();
  setStatus('');
  editor.focus();
}

async function openFile(path: string): Promise<void> {
  if (current?.path === path || !confirmDiscard()) return;
  try {
    loadDocument(await readFile(path));
  } catch (error) {
    console.error(error);
    setStatus(`Não foi possível abrir ${path}: ${messageOf(error)}`, 'error');
  }
}

/** Called by the file browser; a thrown Error is shown inside the browser. */
async function createAndOpen(path: string): Promise<void> {
  if (!confirmDiscard()) throw new Error('Cancelado: há alterações não salvas.');
  try {
    loadDocument(await createFile(path));
  } catch (error) {
    if (error instanceof ConflictError) throw new Error(`Já existe: ${path}`, { cause: error });
    throw error;
  }
}

/** Today's file in the docs root: created when missing, otherwise just opened. */
async function openToday(): Promise<void> {
  const path = `${today()}.md`;
  if (!confirmDiscard()) return;
  try {
    loadDocument(await createFile(path));
  } catch (error) {
    if (error instanceof ConflictError) {
      current = null; // Already confirmed above; skip openFile's own check.
      await openFile(path);
      return;
    }
    console.error(error);
    setStatus(`Não foi possível criar ${path}: ${messageOf(error)}`, 'error');
  }
}

/** Whether the document is saved afterwards. */
async function save(): Promise<boolean> {
  if (!current) return false;
  if (!isDirty()) return true;
  const doc = editor.getDoc();
  try {
    const { mtimeMs } = await saveFile(current.path, doc.toString(), current.mtimeMs);
    current.mtimeMs = mtimeMs;
    savedDoc = doc;
    updateStatusBar();
    setStatus(`Salvo às ${new Date().toLocaleTimeString()}`);
    return true;
  } catch (error) {
    console.error(error);
    if (error instanceof ConflictError) {
      setStatus('O arquivo mudou no disco desde que foi aberto. Nada foi sobrescrito.', 'error');
    } else {
      setStatus(`Falha ao salvar: ${messageOf(error)}`, 'error');
    }
    return false;
  }
}

filesButton.addEventListener('click', () => void showFileBrowser());
saveButton.addEventListener('click', () => void save());
settingsButton.addEventListener('click', () => settingsDialog.show());
fileBrowserDialog.addEventListener('close', restoreFocus);
settingsDialogElement.addEventListener('close', restoreFocus);

const startActions = new Map<string, () => void>([
  ['n', () => void openToday()],
  ['e', () => void showFileBrowser()],
  ['-', () => void showFileBrowser()],
  ['s', () => settingsDialog.show()],
]);

for (const button of startPage.querySelectorAll<HTMLElement>('[data-key]')) {
  button.addEventListener('click', () => startActions.get(button.dataset.key ?? '')?.());
}

document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    void save();
    return;
  }
  const dialogOpen = document.querySelector('dialog[open]');
  const modified = event.ctrlKey || event.metaKey || event.altKey;
  const action = startActions.get(event.key);
  if (isStartView() && !dialogOpen && !modified && action) {
    event.preventDefault();
    action();
  }
});

window.addEventListener('beforeunload', (event) => {
  if (isDirty()) event.preventDefault();
});

void loadInitialSettings();
showStartPage();
