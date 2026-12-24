/** Shared handling for the panel's own forms: one submission at a time, busy state, focus. */

export function inputValue(id: string): string {
  return (document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null)?.value ?? '';
}

/** Runs `submit` for each submission; the button shows `busyLabel` until it settles. */
export function onSubmit(
  form: HTMLFormElement | null,
  busyLabel: string,
  submit: (form: HTMLFormElement) => Promise<void>
): void {
  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (form.getAttribute('aria-busy') === 'true') return;
    const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    const label = button?.textContent ?? '';
    form.setAttribute('aria-busy', 'true');
    if (button) {
      button.disabled = true;
      button.textContent = busyLabel;
    }
    void submit(form).finally(() => {
      form.setAttribute('aria-busy', 'false');
      if (!button) return;
      button.disabled = false;
      button.textContent = label;
      if (document.activeElement === document.body) button.focus();
    });
  });
}
