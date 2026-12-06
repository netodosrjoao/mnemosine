// Settings modal: every change is applied immediately and saved (debounced).

import { closeOnBackdropClick, requireElement } from './dom.ts';
import {
  DEFAULTS,
  LIMITS,
  NUMERIC_SETTINGS,
  applySettings,
  sanitize,
  saveSettings,
  type NumericSetting,
  type Settings,
} from './settings.ts';

const FORMATTERS: Readonly<Record<NumericSetting, (value: number) => string>> = {
  textWidth: (value) => `${value} caracteres`,
  fontSize: (value) => `${value} px`,
  lineHeight: (value) => value.toFixed(1),
};

type Field = HTMLInputElement | HTMLSelectElement;

export interface SettingsDialogOptions {
  /** Sanitized settings. */
  initial: Settings;
  /** Called after settings are applied. */
  onApply: () => void;
  /** Called when saving fails. */
  onError: (error: unknown) => void;
}

export class SettingsDialog {
  readonly dialog: HTMLDialogElement;
  readonly form: HTMLFormElement;
  readonly onApply: () => void;
  readonly onError: (error: unknown) => void;
  settings: Settings;

  constructor(dialog: HTMLDialogElement, { initial, onApply, onError }: SettingsDialogOptions) {
    this.dialog = dialog;
    this.form = requireElement('form', HTMLFormElement, dialog);
    this.onApply = onApply;
    this.onError = onError;
    this.settings = initial;

    for (const name of NUMERIC_SETTINGS) {
      const { min, max, step } = LIMITS[name];
      Object.assign(this.field(name), { min: String(min), max: String(max), step: String(step) });
    }

    this.form.addEventListener('input', () => this.update(this.readForm()));
    this.form.addEventListener('submit', (event) => event.preventDefault());
    requireElement('[data-action="reset"]', HTMLButtonElement, dialog).addEventListener(
      'click',
      () => {
        this.update({ ...DEFAULTS });
        this.fillForm();
      },
    );
    requireElement('[data-action="close"]', HTMLButtonElement, dialog).addEventListener(
      'click',
      () => dialog.close(),
    );
    closeOnBackdropClick(dialog);
  }

  show(): void {
    this.fillForm();
    if (!this.dialog.open) this.dialog.showModal();
  }

  /** Replaces the current settings, e.g. once the server copy has loaded. */
  setSettings(settings: Settings): void {
    this.settings = settings;
    if (this.dialog.open) this.fillForm();
  }

  private field(name: keyof Settings): Field {
    const element = this.form.elements.namedItem(name);
    if (element instanceof HTMLInputElement || element instanceof HTMLSelectElement) return element;
    throw new Error(`Missing settings field: ${name}`);
  }

  private readForm(): Settings {
    return sanitize({
      theme: this.field('theme').value,
      textWidth: this.field('textWidth').value,
      fontSize: this.field('fontSize').value,
      fontFamily: this.field('fontFamily').value,
      lineHeight: this.field('lineHeight').value,
    });
  }

  private fillForm(): void {
    for (const [name, value] of Object.entries(this.settings)) {
      this.field(name as keyof Settings).value = String(value);
    }
    this.updateOutputs();
  }

  private updateOutputs(): void {
    for (const name of NUMERIC_SETTINGS) {
      const output = requireElement(`output[for="${name}"]`, HTMLOutputElement, this.form);
      output.textContent = FORMATTERS[name](this.settings[name]);
    }
  }

  private update(settings: Settings): void {
    this.settings = settings;
    applySettings(settings);
    this.updateOutputs();
    this.onApply();
    saveSettings(settings, this.onError);
  }
}
